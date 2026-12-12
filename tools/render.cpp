// Render the recorded media timeline, never a synthetic progress counter.
// The companion verifier checks both channels, frame positions and handoffs.
#include <boost/json.hpp>
#include <cairo-ft.h>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <sstream>
#include <vector>

namespace {
namespace json = boost::json;
using std::string;
using std::to_string;
constexpr int width = 1600, height = 900, fps = 30;
constexpr double pi = 3.14159265358979;
constexpr int paper = 0xf6f7f4, ink = 0x172422, panel = 0x13211f, green = 0x087958;
constexpr int lime = 0xc0fb68, blue = 0x80c7f5, yellow = 0xffd48b, white = 0xffffff;
constexpr int muted = 0x5b6966, light = 0xb7cac4, edge = 0xd7ddda;
enum Weight { Book, Bold, Mono };
enum Align { Left, Center, Right };
struct Font {
    FT_Face native = nullptr;
    cairo_font_face_t* face = nullptr;
    void load(FT_Library& ft, const string& name) {
        string path = ".work/video/" + name + ".ttf";
        if (FT_New_Face(ft, path.c_str(), 0, &native)) throw std::runtime_error("Missing " + path);
        face = cairo_ft_font_face_create_for_ft_face(native, FT_LOAD_NO_HINTING);
        if (cairo_font_face_status(face)) throw std::runtime_error("Could not load " + path);
    }
    ~Font() {
        if (face) cairo_font_face_destroy(face);
        if (native) FT_Done_Face(native);
    }
};
struct Surface {
    FT_Library ft = nullptr;
    Font fonts[3];
    cairo_surface_t* image = cairo_image_surface_create(CAIRO_FORMAT_ARGB32, width, height);
    cairo_t* c = cairo_create(image);
    Surface() {
        if (FT_Init_FreeType(&ft)) throw std::runtime_error("FreeType initialization failed");
        fonts[0].load(ft, "book");
        fonts[1].load(ft, "bold");
        fonts[2].load(ft, "mono");
        cairo_set_line_cap(c, CAIRO_LINE_CAP_ROUND);
        cairo_set_line_join(c, CAIRO_LINE_JOIN_ROUND);
    }
    ~Surface() {
        cairo_destroy(c);
        cairo_surface_destroy(image);
    }
    void color(int col, double opacity = 1) {
        cairo_set_source_rgba(c, ((col >> 16) & 255) / 255., ((col >> 8) & 255) / 255., (col & 255) / 255.,
                              opacity);
    }
    void box(double x, double y, double w, double h, double r, int col, int border = -1, double opacity = 1) {
        cairo_new_sub_path(c);
        cairo_arc(c, x + w - r, y + r, r, -pi / 2, 0);
        cairo_arc(c, x + w - r, y + h - r, r, 0, pi / 2);
        cairo_arc(c, x + r, y + h - r, r, pi / 2, pi);
        cairo_arc(c, x + r, y + r, r, pi, 1.5 * pi);
        cairo_close_path(c);
        color(col, opacity);
        if (border < 0)
            cairo_fill(c);
        else {
            cairo_fill_preserve(c);
            color(border);
            cairo_set_line_width(c, 1.5);
            cairo_stroke(c);
        }
    }
    void line(double x, double y, double x2, double y2, double size, int col, double alpha = 1) {
        color(col, alpha);
        cairo_set_line_width(c, size);
        cairo_move_to(c, x, y);
        cairo_line_to(c, x2, y2);
        cairo_stroke(c);
    }
    void dot(double x, double y, double radius, int col, double alpha = 1) {
        color(col, alpha);
        cairo_arc(c, x, y, radius, 0, 2 * pi);
        cairo_fill(c);
    }
    void label(double x, double y, const string& text, int size, int col, Weight font = Book,
               Align align = Left) {
        cairo_set_font_face(c, fonts[font].face);
        cairo_set_font_size(c, size);
        cairo_text_extents_t bounds;
        cairo_text_extents(c, text.c_str(), &bounds);
        x -= align == Left ? 0 : align == Right ? bounds.x_advance : bounds.x_advance / 2;
        color(col);
        cairo_move_to(c, x, y);
        cairo_show_text(c, text.c_str());
    }
    void chip(double x, double y, int col) {
        cairo_save(c);
        cairo_translate(c, x, y);
        box(0, 0, 54, 44, 7, col, -1, .08);
        for (int k = 0; k < 4; k++) {
            double offset = 12 + 10 * k;
            for (int i : {0, 1}) {
                line(offset, i * 44, offset, i * 58 - 7, 3, col);
                line(i * 54, offset - 5, i * 68 - 7, offset - 5, 3, col);
            }
        }
        box(0, 0, 54, 44, 7, col);
        color(col == ink ? white : panel);
        cairo_rectangle(c, 8, 8, 38, 28);
        cairo_fill(c);
        box(14, 14, 26, 16, 2, col);
        cairo_restore(c);
    }
    void flush(bool preview) {
        cairo_surface_flush(image);
        if (cairo_status(c)) throw std::runtime_error(cairo_status_to_string(cairo_status(c)));
        if (preview) {
            if (cairo_surface_write_to_png(image, ".work/video/preview.png"))
                throw std::runtime_error("PNG write failed");
        } else {
            size_t n = cairo_image_surface_get_stride(image) * height;
            if (std::fwrite(cairo_image_surface_get_data(image), 1, n, stdout) != n)
                throw std::runtime_error("short write");
        }
    }
};

string read(const string& path) {
    std::ifstream in(path, std::ios::binary);
    if (!in) throw std::runtime_error("missing " + path);
    std::ostringstream data;
    data << in.rdbuf();
    return data.str();
}
string str(const json::object& o, const char* name) {
    return string(o.at(name).as_string());
}
double val(const json::object& o, const char* name) {
    return o.at(name).to_number<double>();
}
string fmt(double d, int places = 1) {
    char t[50];
    std::snprintf(t, sizeof(t), "%.*f", places, d);
    return t;
}
string timer(double t) {
    int ticks = std::round(t * 10);
    char b[40];
    std::snprintf(b, sizeof(b), "%02d:%02d.%d", ticks / 600, ticks / 10 % 60, ticks % 10);
    return b;
}
struct Cut {
    int request, at, replayed;
    double bytes, capture, ms;
    string node;
};
struct Recording : Surface {
    static constexpr int bars = 456, left = 104, right = 1496, length = right - left;
    json::value example, report;
    std::vector<Cut> cuts;
    double peaks[2][bars]{};
    string devices[2];
    bool voice;
    int total;
    double duration, gap, step, rtt;
    Recording() {
        string folder = std::getenv("EVIDENCE") ? std::getenv("EVIDENCE") : "evidence";
        example = json::parse(read(folder + "/example.json"));
        report = json::parse(read(folder + "/migrated.json"));
        auto& e = example.as_object();
        auto& r = report.as_object();
        gap = val(e, "gap_ms");
        step = val(r.at("compute_ms").as_object(), "p95");
        rtt = val(r.at("rtt_ms").as_object(), "p95");
        auto& frames = e.at("frames").as_array();
        auto& hello = e.at("greeting").as_object();
        voice = hello.contains("reference") && hello.at("reference").as_bool();
        total = frames.size();
        duration = total / 7.5;
        if (total != 450) throw std::runtime_error("expected the verified one-minute fixture");
        for (auto& v : frames) {
            auto& f = v.as_object();
            devices[str(f, "node") == "a" ? 0 : 1] = str(f, "uuid").substr(4, 8);
        }
        for (auto& v : r.at("turns").as_array()) {
            const auto& m = v.as_object();
            int k = val(m, "cut");
            const auto& a = r.at("actions").as_array().at(cuts.size()).as_object();
            cuts.push_back({int(val(a, "frame")), k, int(val(m, "replayed")), val(m, "bytes"),
                            val(m, "capture_ms"), val(m, "total_ms"),
                            str(frames.at(k).as_object(), "node") == "a" ? "A" : "B"});
        }
        auto pcm = read(".work/video/call.pcm");
        if (pcm.size() != size_t(total) * 3200 * 4) throw std::runtime_error("invalid decoded audio");
        for (size_t i = 0; i < pcm.size(); i += 2) {
            int v = int16_t(uint8_t(pcm[i]) | (uint8_t(pcm[i + 1]) << 8));
            auto& peak = peaks[i / 2 % 2][i * bars / pcm.size()];
            peak = std::max(peak, std::abs(v) / 32768.);
        }
    }
    void masthead() {
        color(paper);
        cairo_paint(c);
        box(64, 42, 46, 46, 12, ink);
        for (int j = -2; j <= 2; ++j) {
            int h = 14 - std::abs(j) * 5;
            line(87 + j * 6.5, 65 - h, 87 + j * 6.5, 65 + h, 3.2, lime);
        }
        label(125, 75, "GPU Defrag", 29, ink, Bold);
        label(1536, 73, "RECORDED TEST    /    GOOGLE CLOUD    /    EUROPE-WEST1", 19, muted, Mono, Right);
        label(62, 163, "Live voice migration", 62, ink, Bold);
        label(1536, 158,
              voice ? "Haru-4B   /   Archel voice   /   24 kHz" : "Haru-4B   /   Q8_0   /   24 kHz", 24,
              muted, Book, Right);
    }
    void board(int id, bool current, bool moving, bool released, bool done, bool retiring) {
        const double x = id ? 1080 : 64, y = 208, w = 456;
        const int back = current ? panel : white, fg = current ? white : ink;
        box(x, y, w, 164, 22, back, current ? panel : edge);
        chip(x + 41, y + 59, current ? lime : ink);
        label(x + 127, y + 70, id ? "GPU B" : "GPU A", 34, fg, Bold);
        label(x + 127, y + 112, "NVIDIA L4   /   " + devices[id], 20, current ? light : muted, Mono);
        auto state = done       ? "Released"
                     : current  ? "Serving"
                     : moving   ? "Syncing"
                     : retiring ? "Releasing"
                     : released ? "Released"
                                : "Ready";
        int accent = done ? muted : current ? ink : moving ? 0x594119 : muted;
        int fill = current ? lime : moving ? 0xffedcd : 0xeff2ef;
        box(x + w - 171, y + 36, 145, 44, 22, fill);
        dot(x + w - 149, y + 58, 5.2, accent);
        label(x + w - 134, y + 65, state, 19, accent, Bold);
    }
    void route(double t, int count, int source, bool moving, bool done, const string& phase) {
        double y = 285;
        bool reverse = source == 1;
        if (moving) {
            const Cut& cut = cuts[count];
            string stage = phase == "copying"     ? "Copying " + fmt(cut.bytes / 1e6) + " MB"
                           : phase == "replaying" ? "Catching up"
                           : phase == "matched"   ? "Verifying output"
                                                  : "Preparing GPU " + cut.node;
            label(800, 252, stage, 30, ink, Bold, Center);
            line(557, y, 1043, y, 3, edge);
            for (int d = 0; d < 6; d++) {
                double u = std::fmod((t - cut.request / 7.5) * .65 + d / 6., 1.);
                if (reverse) u = 1 - u;
                dot(564 + u * 472, y, 5.8, green, .85);
            }
            double x = reverse ? 557 : 1043, dir = reverse ? 1 : -1;
            for (int side : {-1, 1})
                line(x, y, x + dir * 13, y + side * 10, 3.5, green);
            label(800, 335, string("GPU ") + (source ? "B" : "A") + " keeps serving audio", 23, muted, Book,
                  Center);
        } else if (done) {
            label(800, 272, "Call complete", 34, green, Bold, Center);
            label(800, 318, to_string(count) + " handoffs on one connection", 23, muted, Book, Center);
        } else if (count) {
            auto& last = cuts[count - 1];
            label(800, 252, "Moved to GPU " + last.node, 30, ink, Bold, Center);
            line(557, y, 761, y, 2, edge);
            line(839, y, 1043, y, 2, edge);
            dot(800, y, 19, green);
            line(791, y, 797, y + 6, 3.4, white);
            line(797, y + 6, 810, y - 7, 3.4, white);
            label(800, 335, to_string(last.replayed) + " replayed frames matched", 23, muted, Book, Center);
        } else {
            label(800, 266, "One live call", 34, ink, Bold, Center);
            label(800, 315, "A single GPU starts the conversation", 23, muted, Book, Center);
        }
    }
    void wave(double t) {
        box(64, 410, 1472, 314, 23, panel);
        const double u = std::min(t / duration, 1.);
        const double cursor = left + u * length;
        for (int i = 0; i <= 12; i++) {
            double x = left + length * i / 12.;
            line(x, 474, x, 663, 1.1, white, .12);
            if (i % 2 == 0) label(x, 696, fmt(i * duration / 12., 0) + "s", 17, light, Mono, Center);
        }
        dot(left + 5, 447, 6, blue);
        label(left + 23, 454, "Caller", 21, white, Bold);
        dot(left + 110, 447, 6, lime);
        label(left + 128, 454, voice ? "Archel" : "Haru", 21, white, Bold);
        label(right, 456, timer(std::min(t, duration)), 25, white, Mono, Right);
        for (int j = 0; j < 2; j++) {
            double cy = 524 + j * 98;
            int col = j ? lime : blue;
            for (int i = 0; i < bars; i++) {
                double x = left + length * i / double(bars - 1);
                double a = std::clamp(std::pow(peaks[j][i], .57) * 52., .45, 44.);
                line(x, cy - a, x, cy + a, 2.2, col, x <= cursor ? .99 : .31);
            }
        }
        for (auto& cut : cuts) {
            double x = left + length * (cut.at / double(total));
            bool past = x <= cursor;
            line(x, 472, x, 663, 1.9, yellow, past ? 1 : .55);
            box(x - 53, 431, 106, 31, 7, past ? yellow : 0x37433c);
            label(x, 453, cut.node + " / " + to_string(cut.at), 17, past ? ink : yellow, Mono, Center);
        }
        if (t < duration) {
            line(cursor, 474, cursor, 665, 2, white);
            dot(cursor, 474, 4.3, white);
        }
    }
    void metrics(double t, int passed) {
        auto stat = [&](int x, string heading, string n, string unit) {
            label(x, 786, heading, 22, muted, Book);
            label(x, 850, n, 47, ink, Bold);
            cairo_text_extents_t ext;
            cairo_text_extents(c, n.c_str(), &ext);
            if (!unit.empty()) label(x + ext.x_advance + 11, 849, unit, 24, muted, Book);
        };
        int i = std::min(int(t * 7.5), total);
        stat(66, "Matching reply frames", to_string(i), "/ " + to_string(total));
        stat(466, "GPU handoffs", to_string(passed), "/ " + to_string(cuts.size()));
        stat(789, "GPU step · p95", fmt(step), "ms");
        stat(1138, "Est. gap · 160 ms buffer", gap < .001 ? "0" : fmt(gap), "ms");
        for (int x : {413, 736, 1085})
            line(x, 767, x, 856, 1.5, edge);
    }
    void frame(double t, bool preview) {
        const int at = std::min(int(t * 7.5), total - 1);
        auto& f = example.as_object().at("frames").as_array().at(at).as_object();
        const int own = str(f, "node") == "a" ? 0 : 1;
        const int n = val(f, "epoch");
        const bool done = t >= duration, moving = n < int(cuts.size()) && at >= cuts[n].request && !done;
        masthead();
        for (int id : {0, 1})
            board(id, !done && own == id, moving, n > 0, done,
                  str(f.at("move").as_object(), "phase") == "retiring");
        route(t, n, own, moving, done, str(f.at("move").as_object(), "phase"));
        wave(t);
        metrics(t, n);
        flush(preview);
    }
};
} // namespace
int main(int argc, char** argv) try {
    Recording demo;
    if (argc == 2)
        demo.frame(std::clamp(std::stod(argv[1]), 0., demo.duration + 4), true);
    else
        for (int i = 0; i < int((demo.duration + 4) * fps); ++i)
            demo.frame(double(i) / fps, false);
    return 0;
} catch (const std::exception& e) {
    std::cerr << e.what() << std::endl;
    return 1;
}
