/-
  Abstract safety specification for the single publisher in src/call.cpp.
  An inference step is pure once the RNG and every tensor are included in State.
  Slow or failed target operations can be erased or represented by drop.
  The model concerns successful publications, not network delivery or liveness.
-/
import Init

namespace Defrag

structure Adapter (S I O : Type) where
  initial : S
  step : S → I → S × O
  roundtrip : S → S
  lossless : ∀ s, roundtrip s = s

structure Shadow (S : Type) where
  snapshot : Nat
  next : Nat
  state : S

structure Session (S O : Type) where
  next : Nat
  epoch : Nat
  live : S
  shadow : Option (Shadow S)
  visible : List (Nat × O)

variable {S I O : Type} (job : Adapter S I O) (input : Nat → I)

-- Reference execution on one worker, with a never-restarted input stream.
def stateAt : Nat → S
  | 0 => job.initial
  | n+1 => (job.step (stateAt n) (input n)).1

def transcript : Nat → List (Nat × O)
  | 0 => []
  | n+1 => transcript n ++ [(n, (job.step (stateAt job input n) (input n)).2)]

def primary (s : Session S O) : Session S O :=
  let out := job.step s.live (input s.next)
  {s with next := s.next+1, live := out.1, visible := s.visible ++ [(s.next, out.2)]}

def advance (d : Shadow S) : Shadow S :=
  {d with next := d.next+1, state := (job.step d.state (input d.next)).1}

def promote (s : Session S O) (d : Shadow S) : Session S O :=
  let out := job.step d.state (input s.next)
  ⟨s.next+1, s.epoch+1, out.1, none, s.visible ++ [(s.next, out.2)]⟩

-- A reservation can be withdrawn at any point before the publication.
-- The exact policy is deliberately arbitrary. The proof holds for all of them.
variable (grant : Session S O → Prop)

inductive Reach : Session S O → Prop where
  | start : Reach ⟨0, 0, job.initial, none, []⟩
  | freeze {s} (h : Reach s) (idle : s.shadow = none) :
      Reach {s with shadow := some ⟨s.next, s.next, job.roundtrip s.live⟩}
  | publish {s} (h : Reach s) : Reach (primary job input s)
  | replay {s d} (h : Reach s) (held : s.shadow = some d) (lag : d.next < s.next)
      (matched : s.visible[d.next]? = some (d.next, (job.step d.state (input d.next)).2)) :
      Reach {s with shadow := some (advance job input d)}
  | drop {s} (h : Reach s) : Reach {s with shadow := none}
  | commit {s d} (h : Reach s) (held : s.shadow = some d)
      (tested : d.snapshot < d.next) (caught : d.next = s.next)
      (equal : (job.step d.state (input s.next)).2 = (job.step s.live (input s.next)).2)
      (eligible : grant s) : Reach (promote job input s d)

structure Valid (s : Session S O) : Prop where
  owner : s.live = stateAt job input s.next
  trace : s.visible = transcript job input s.next
  bound : s.epoch ≤ s.next
  candidate : ∀ d, s.shadow = some d →
    d.snapshot ≤ d.next ∧ d.next ≤ s.next ∧ d.state = stateAt job input d.next

theorem invariant {s} (h : Reach job input grant s) : Valid job input s := by
  induction h with
  | start => exact ⟨rfl, rfl, Nat.le_refl 0, by simp⟩
  | @freeze s _ _ ih =>
    refine ⟨ih.owner, ih.trace, ih.bound, ?_⟩
    intro d held
    cases Option.some.inj held
    exact ⟨Nat.le_refl _, Nat.le_refl _, (job.lossless s.live).trans ih.owner⟩
  | @publish s _ ih =>
    refine ⟨?_, ?_, Nat.le.step ih.bound, ?_⟩
    · simp [primary, stateAt, ih.owner]
    · simp [primary, transcript, ih.owner, ih.trace]
    · intro d held
      obtain ⟨lo, hi, same⟩ := ih.candidate d held
      exact ⟨lo, Nat.le.step hi, same⟩
  | @replay s d _ held lag _ ih =>
    refine ⟨ih.owner, ih.trace, ih.bound, ?_⟩
    intro d' h'
    cases Option.some.inj h'
    obtain ⟨lo, _, same⟩ := ih.candidate d held
    exact ⟨Nat.le.step lo, lag, by simp [advance, stateAt, same]⟩
  | drop _ ih => exact ⟨ih.owner, ih.trace, ih.bound, by simp⟩
  | @commit s d _ held _ caught _ _ ih =>
    have same := (ih.candidate d held).2.2
    rw [caught] at same
    refine ⟨?_, ?_, Nat.succ_le_succ ih.bound, by simp [promote]⟩
    · simp [promote, stateAt, same]
    · simp [promote, transcript, same, ih.trace]

theorem numbering (n : Nat) :
    (transcript job input n).map Prod.fst = List.range n := by
  induction n with
  | zero => rfl
  | succ n ih => simp [transcript, ih, List.range_succ]

-- No emitted prefix can repeat, skip, reorder or change a result.
theorem continuity {s} (h : Reach job input grant s) :
    s.visible = transcript job input s.next ∧
    s.visible.map Prod.fst = List.range s.next ∧
    s.live = stateAt job input s.next := by
  have valid := invariant job input grant h
  exact ⟨valid.trace, valid.trace ▸ numbering job input s.next, valid.owner⟩

-- This local statement does not need the round-trip law or a reachable
-- session. The equality check alone protects the cut frame, not future ones.
theorem trial_output {s : Session S O} {d : Shadow S}
    (equal : (job.step d.state (input s.next)).2 = (job.step s.live (input s.next)).2) :
    (promote job input s d).visible = (primary job input s).visible := by
  simp [promote, primary, equal]

end Defrag

#print axioms Defrag.continuity
#print axioms Defrag.trial_output
