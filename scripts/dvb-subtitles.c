/* Text -> libass bitmaps -> FFmpeg DVB display sets. No programme video decoded.
 * Uses the public libass API and avcodec_encode_subtitle/avformat APIs.
 */
#include <ass/ass.h>
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/mem.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static void check(int rc, const char *operation) {
    if (rc < 0) { char msg[AV_ERROR_MAX_STRING_SIZE]; av_strerror(rc, msg, sizeof msg); fprintf(stderr, "%s: %s\n", operation, msg); exit(1); }
}
static int compare_time(const void *a, const void *b) {
    int64_t x = *(const int64_t *)a, y = *(const int64_t *)b;
    return (x > y) - (x < y);
}
// Limits of an HD DVB subtitle decoder (320 KiB pixel buffer, 4 bits a pixel).
#define MAX_PIXELS (320 * 1024 * 2)
#define MAX_REGIONS 8
// A PES packet holds 65,535 bytes. Imported font sizes once made display sets of
// 97 kB, which cannot be sent as one valid packet and may crash a TV.
#define MAX_SET_BYTES 48000
#define MAX_REGION_HEIGHT 160
#define ROW_GAP 48
static int row_used(const AVSubtitleRect *rect, const uint32_t *palette, int y) {
    for (int x = 0; x < rect->w; x++) if (palette[rect->data[0][y * rect->w + x]] >> 24) return 1;
    return 0;
}
// Older TVs need DVB's 16-colour RLE, so spend the 16 entries on the shades that
// white text with a black outline really has: clear to black around the outline,
// then black to white around the letter. An even grid of four opacities and four
// greys left only two steps on each edge, which looked pixelated.
#define FADE_STEPS 6
static void fill_palette(uint32_t *palette) {
    palette[0] = 0;
    for (int i = 1; i <= FADE_STEPS; i++) palette[i] = (uint32_t)(i * 255 / (FADE_STEPS + 1)) << 24;
    int greys = 15 - FADE_STEPS;
    for (int i = 0; i < greys; i++) {
        unsigned v = i * 255 / (greys - 1);
        palette[FADE_STEPS + 1 + i] = 0xff000000u | (v << 16) | (v << 8) | v;
    }
}
// Nearest entry by opacity and by the light it adds (grey is premultiplied).
static uint8_t nearest_entry(const uint32_t *palette, int alpha, int grey) {
    static uint8_t known[256][256]; // entry + 1
    if (known[alpha][grey]) return known[alpha][grey] - 1;
    int best = 0, least = INT32_MAX;
    for (int i = 0; i < 16; i++) {
        int a = palette[i] >> 24, da = alpha - a, dg = grey - (int)(palette[i] & 255) * a / 255;
        if (da * da + dg * dg < least) { least = da * da + dg * dg; best = i; }
    }
    known[alpha][grey] = (uint8_t)(best + 1);
    return (uint8_t)best;
}
static AVSubtitle bitmap(ASS_Image *images, int width, int height) {
    AVSubtitle sub = {0};
    int left = width, top = height, right = 0, bottom = 0;
    for (ASS_Image *im = images; im; im = im->next) {
        if (!im->w || !im->h || (im->color & 255) == 255) continue;
        if (im->dst_x < left) left = im->dst_x;
        if (im->dst_y < top) top = im->dst_y;
        if (im->dst_x + im->w > right) right = im->dst_x + im->w;
        if (im->dst_y + im->h > bottom) bottom = im->dst_y + im->h;
    }
    if (left < 0) left = 0;
    if (top < 0) top = 0;
    if (right > width) right = width;
    if (bottom > height) bottom = height;
    if (right <= left || bottom <= top) return sub;
    int w = right - left, h = bottom - top;
    uint8_t *grey = av_mallocz((size_t)w * h), *alpha = av_mallocz((size_t)w * h);
    if (!grey || !alpha) exit(1);
    for (ASS_Image *im = images; im; im = im->next) {
        int opacity = 255 - (im->color & 255);
        int luminance = (77 * ((im->color >> 24) & 255) + 150 * ((im->color >> 16) & 255) + 29 * ((im->color >> 8) & 255)) / 256;
        for (int y = 0; y < im->h; y++) for (int x = 0; x < im->w; x++) {
            int dx = im->dst_x + x - left, dy = im->dst_y + y - top;
            if (dx < 0 || dy < 0 || dx >= w || dy >= h) continue;
            size_t p = (size_t)dy * w + dx;
            int a = im->bitmap[(size_t)y * im->stride + x] * opacity / 255;
            grey[p] = (luminance * a + grey[p] * (255 - a)) / 255;
            alpha[p] = a + alpha[p] * (255 - a) / 255;
        }
    }
    sub.num_rects = 1;
    sub.rects = av_mallocz(sizeof(*sub.rects));
    sub.rects[0] = av_mallocz(sizeof(AVSubtitleRect));
    AVSubtitleRect *rect = sub.rects[0];
    rect->type = SUBTITLE_BITMAP;
    rect->x = left; rect->y = top; rect->w = w; rect->h = h;
    rect->nb_colors = 16; rect->linesize[0] = w;
    rect->data[0] = av_malloc((size_t)w * h);
    rect->data[1] = av_malloc(16 * sizeof(uint32_t));
    if (!rect->data[0] || !rect->data[1]) exit(1);
    uint32_t *palette = (uint32_t *)rect->data[1];
    fill_palette(palette);
    for (size_t p = 0; p < (size_t)w * h; p++)
        rect->data[0][p] = nearest_entry(palette, alpha[p], grey[p]);
    av_free(grey); av_free(alpha);
    // EN 300 743 5.1.4: regions must not share a horizontal scan line. A TV may
    // drop a region beside another one, which used to hide the second line of a
    // long caption. Use one region for each block of rows, never tiles in a row.
    AVSubtitle rows = {0};
    rows.rects = av_mallocz(MAX_REGIONS * sizeof(*rows.rects));
    if (!rows.rects) exit(1);
    int64_t pixels = 0;
    // Work upwards from the bottom: if a cue is too large, dialogue survives.
    for (int end = h; end > 0 && rows.num_rects < MAX_REGIONS;) {
        while (end > 0 && !row_used(rect, palette, end - 1)) end--;
        if (!end) break;
        int start = end - 1;
        for (int y = start; y >= 0 && start - y <= ROW_GAP && end - y <= MAX_REGION_HEIGHT; y--)
            if (row_used(rect, palette, y)) start = y;
        // FFmpeg codes the two fields with height >> 1 rows each: an odd last
        // row would be lost. Whole bytes of 4-bit pixels need an even width.
        int y0 = top + start, y1 = top + end;
        if ((y1 - y0) & 1) { if (y0 > 0 && (rows.num_rects || y1 == height)) y0--; else y1++; }
        int x0 = w, x1 = 0;
        for (int y = start; y < end; y++) for (int x = 0; x < w; x++)
            if (palette[rect->data[0][y * w + x]] >> 24) { if (x < x0) x0 = x; if (x >= x1) x1 = x + 1; }
        x0 = (left + x0) & ~7; x1 = (left + x1 + 7) & ~7;
        if (x1 > width) x1 = width;
        int rw = x1 - x0, rh = y1 - y0;
        if (pixels + (int64_t)rw * rh > MAX_PIXELS) { fprintf(stderr, "Caption exceeds the DVB pixel buffer; dropped its upper part\n"); break; }
        pixels += (int64_t)rw * rh;
        AVSubtitleRect *part = av_mallocz(sizeof(*part));
        if (!part) exit(1);
        part->type = SUBTITLE_BITMAP;
        part->x = x0; part->y = y0; part->w = rw; part->h = rh;
        part->nb_colors = 16; part->linesize[0] = rw;
        part->data[0] = av_mallocz((size_t)rw * rh); // entry 0 is transparent
        part->data[1] = av_memdup(rect->data[1], 16 * sizeof(uint32_t));
        if (!part->data[0] || !part->data[1]) exit(1);
        for (int y = start; y < end; y++) for (int x = 0; x < w; x++) {
            int dx = left + x - x0, dy = top + y - y0;
            if (dx >= 0 && dx < rw && dy >= 0 && dy < rh) part->data[0][dy * rw + dx] = rect->data[0][y * w + x];
        }
        rows.rects[rows.num_rects++] = part;
        end = start;
    }
    // Page composition lists regions by increasing vertical address.
    for (unsigned i = 0; i < rows.num_rects / 2; i++) {
        AVSubtitleRect *swap = rows.rects[i];
        rows.rects[i] = rows.rects[rows.num_rects - 1 - i];
        rows.rects[rows.num_rects - 1 - i] = swap;
    }
    avsubtitle_free(&sub);
    return rows;
}
typedef struct { uint8_t *data; int size; } DisplaySet;
static DisplaySet encode(AVCodecContext *encoder, AVSubtitle *sub) {
    int capacity = 4 * 1024 * 1024;
    DisplaySet set = { av_malloc(capacity), 0 };
    if (!set.data) exit(1);
    sub->end_display_time = 1000;
    set.size = avcodec_encode_subtitle(encoder, set.data, capacity, sub);
    check(set.size, "encode DVB display set");
    return set;
}
// A repeat keeps its version numbers and says "acquisition point": a TV that
// just tuned in shows it, and one that already has it need not start again.
// FFmpeg marks every set as "mode change", which makes the TV rebuild the page.
// Returns a page that says "nothing changed" (normal case), without the regions.
static DisplaySet mark_repeat(DisplaySet *set) {
    DisplaySet same = { av_mallocz(set->size), 0 };
    if (!same.data) exit(1);
    for (int at = 0; at + 6 <= set->size && set->data[at] == 0x0f;) {
        int type = set->data[at + 1], length = (set->data[at + 4] << 8) | set->data[at + 5];
        if (type == 0x10 || type == 0x14 || type == 0x80) { // page, display, end of set
            memcpy(same.data + same.size, set->data + at, 6 + length);
            if (type == 0x10) {
                same.data[same.size + 7] &= 0xf3;
                set->data[at + 7] = (set->data[at + 7] & 0xf3) | (1 << 2);
            }
            same.size += 6 + length;
        }
        at += 6 + length;
    }
    return same;
}
static void write_set(AVFormatContext *mux, AVStream *stream, const DisplaySet *set, int64_t from, int64_t until) {
    AVPacket *packet = av_packet_alloc();
    check(av_new_packet(packet, set->size), "allocate packet");
    memcpy(packet->data, set->data, set->size);
    packet->stream_index = stream->index;
    packet->pts = packet->dts = av_rescale_q(from, (AVRational){1,1000}, stream->time_base);
    packet->duration = av_rescale_q(until - from, (AVRational){1,1000}, stream->time_base);
    packet->flags |= AV_PKT_FLAG_KEY;
    check(av_interleaved_write_frame(mux, packet), "mux DVB packet");
    av_packet_free(&packet);
}
static int verify(const char *file) {
    AVFormatContext *input = NULL;
    check(avformat_open_input(&input, file, NULL, NULL), "open DVB verification input");
    check(avformat_find_stream_info(input, NULL), "probe DVB verification input");
    int index = av_find_best_stream(input, AVMEDIA_TYPE_SUBTITLE, -1, -1, NULL, 0);
    check(index, "find DVB stream");
    AVStream *stream = input->streams[index];
    if (stream->codecpar->codec_id != AV_CODEC_ID_DVB_SUBTITLE) return 1;
    AVCodecContext *decoder = avcodec_alloc_context3(avcodec_find_decoder(AV_CODEC_ID_DVB_SUBTITLE));
    check(avcodec_parameters_to_context(decoder, stream->codecpar), "DVB decoder parameters");
    check(avcodec_open2(decoder, decoder->codec, NULL), "open DVB decoder");
    AVPacket *packet = av_packet_alloc();
    int nonempty = 0, clear = 0, max_depth = 0, max_regions = 0, max_bytes = 0, shared_rows = 0;
    int64_t white_pixels = 0, black_pixels = 0;
    int64_t previous = INT64_MIN;
    while (av_read_frame(input, packet) >= 0) {
        if (packet->stream_index == index) {
            // Check the actual region depth, not the decoder's palette size
            // (FFmpeg expands every decoded CLUT to 256 entries).
            int region_y[256], region_h[256] = {0}, listed[256], regions = 0;
            if (packet->size > max_bytes) max_bytes = packet->size;
            for (int at = 0; at + 6 <= packet->size && packet->data[at] == 0x0f;) {
                int length = (packet->data[at + 4] << 8) | packet->data[at + 5];
                if (at + 6 + length > packet->size) return 1;
                if (packet->data[at + 1] == 0x10)
                    for (int r = at + 8; r + 6 <= at + 6 + length && regions < 256; r += 6) {
                        listed[regions] = packet->data[r];
                        region_y[regions++] = (packet->data[r + 4] << 8) | packet->data[r + 5];
                    }
                if (packet->data[at + 1] == 0x11 && length >= 7) {
                    region_h[packet->data[at + 6]] = (packet->data[at + 10] << 8) | packet->data[at + 11];
                    int depth = (packet->data[at + 12] >> 2) & 7;
                    if (depth >= 1 && depth <= 3 && (1 << depth) > max_depth) max_depth = 1 << depth;
                }
                at += 6 + length;
            }
            if (regions > max_regions) max_regions = regions;
            for (int r = 0; r < regions; r++) for (int o = r + 1; o < regions; o++)
                if (region_y[r] < region_y[o] + region_h[listed[o]] && region_y[o] < region_y[r] + region_h[listed[r]]) shared_rows = 1;
            if (packet->pts != AV_NOPTS_VALUE && packet->pts < previous) return 1;
            if (packet->pts != AV_NOPTS_VALUE) previous = packet->pts;
            AVSubtitle subtitle = {0};
            int got = 0;
            check(avcodec_decode_subtitle2(decoder, &subtitle, &got, packet), "decode actual DVB bitmap");
            if (got) {
                if (!subtitle.num_rects) clear++;
                else {
                    int visible = 0;
                    for (unsigned r = 0; r < subtitle.num_rects; r++) {
                        AVSubtitleRect *rect = subtitle.rects[r];
                        if (rect->type != SUBTITLE_BITMAP || !rect->data[0] || !rect->data[1]) return 1;
                        uint32_t *palette = (uint32_t *)rect->data[1];
                        for (int y = 0; y < rect->h; y++) for (int x = 0; x < rect->w; x++) {
                            uint32_t color = palette[rect->data[0][y * rect->linesize[0] + x]];
                            if (color >> 24) visible = 1;
                            if ((color >> 24) >= 170) {
                                if (((color >> 16) & 255) >= 180 && ((color >> 8) & 255) >= 180 && (color & 255) >= 180) white_pixels++;
                                if (((color >> 16) & 255) < 64 && ((color >> 8) & 255) < 64 && (color & 255) < 64) black_pixels++;
                            }
                        }
                    }
                    nonempty += visible;
                }
            }
            avsubtitle_free(&subtitle);
        }
        av_packet_unref(packet);
    }
    av_packet_free(&packet); avcodec_free_context(&decoder); avformat_close_input(&input);
    printf("{\"nonempty\":%d,\"clear\":%d,\"maxDepth\":%d,\"whitePixels\":%lld,\"blackPixels\":%lld,\"maxRegions\":%d,\"sharedRows\":%d,\"maxBytes\":%d}\n",
        nonempty, clear, max_depth, (long long)white_pixels, (long long)black_pixels, max_regions, shared_rows, max_bytes);
    return nonempty ? 0 : 1;
}
int main(int argc, char **argv) {
    if (argc == 3 && !strcmp(argv[1], "--verify")) return verify(argv[2]);
    if (argc != 7 && argc != 8) { fprintf(stderr, "usage: render input.ass output.mkv width height duration-ms iso639-language [fonts-directory]\n"); return 2; }
    int width = atoi(argv[3]), height = atoi(argv[4]);
    int64_t duration = strtoll(argv[5], NULL, 10);
    if (width < 1 || width > 4096 || height < 1 || height > 2160 || duration < 1 || duration > 24 * 3600000LL) return 2;
    ASS_Library *library = ass_library_init();
    if (argc == 8) ass_set_fonts_dir(library, argv[7]);
    ASS_Renderer *renderer = ass_renderer_init(library);
    ass_set_frame_size(renderer, width, height);
    ass_set_storage_size(renderer, width, height);
    // Scale inline \fs overrides as well as default styles; changing only the
    // style FontSize leaves many imported SRT/ASS dialogue cues oversized.
    ass_set_font_scale(renderer, 0.65);
    ass_set_fonts(renderer, NULL, "DejaVu Sans", ASS_FONTPROVIDER_AUTODETECT, NULL, 1);
    ASS_Track *track = ass_read_file(library, argv[1], "UTF-8");
    if (!track || !track->n_events) { fprintf(stderr, "No subtitle cues\n"); return 1; }
    // Prepared text is static, so the picture changes only where a cue starts or
    // ends. Rendering in between would only cost time on the Pi.
    int64_t *times = malloc(((size_t)track->n_events * 2 + 2) * sizeof(*times));
    if (!times) return 1;
    size_t count = 0;
    times[count++] = 0;
    for (int i = 0; i < track->n_events; i++) {
        int64_t a = track->events[i].Start, b = a + track->events[i].Duration;
        if (a >= 0 && a < duration) times[count++] = a;
        if (b >= 0 && b < duration) times[count++] = b;
    }
    times[count++] = duration;
    qsort(times, count, sizeof(*times), compare_time);
    AVCodecContext *encoder = avcodec_alloc_context3(avcodec_find_encoder(AV_CODEC_ID_DVB_SUBTITLE));
    encoder->width = width; encoder->height = height; encoder->time_base = (AVRational){1,1000};
    // MPEG-TS needs the fifth byte to signal HD subtitle decoding. Without it
    // FFmpeg defaults to legacy type 0x10, even with an HD display definition.
    encoder->extradata = av_mallocz(5 + AV_INPUT_BUFFER_PADDING_SIZE); encoder->extradata_size = 5;
    encoder->extradata[1] = 1; encoder->extradata[3] = 1;
    encoder->extradata[4] = width > 720 || height > 576 ? 0x14 : 0x10;
    check(avcodec_open2(encoder, encoder->codec, NULL), "open DVB encoder");
    AVFormatContext *mux = NULL;
    check(avformat_alloc_output_context2(&mux, NULL, "matroska", argv[2]), "create cache muxer");
    AVStream *stream = avformat_new_stream(mux, NULL);
    check(avcodec_parameters_from_context(stream->codecpar, encoder), "subtitle parameters");
    stream->time_base = (AVRational){1,1000};
    av_dict_set(&stream->metadata, "language", argv[6], 0);
    av_dict_set(&stream->metadata, "title", "Selectable LKP subtitles", 0);
    check(avio_open(&mux->pb, argv[2], AVIO_FLAG_WRITE), "open cache");
    check(avformat_write_header(mux, NULL), "write subtitle header");
    int emitted = 0;
    for (size_t i = 0; i + 1 < count; i++) {
        int64_t from = times[i], until = times[i + 1];
        if (from == until) continue;
        AVSubtitle sub = bitmap(ass_render_frame(renderer, track, from, NULL), width, height);
        // Do not blank and rebuild the page for a gap nobody can see.
        while (sub.num_rects && i + 2 < count) {
            int64_t next = times[i + 2];
            if (next - until >= 120 || next == duration) break;
            if (next > until && ass_render_frame(renderer, track, until, NULL)) break;
            until = next; i++;
        }
        // FFmpeg holds back live picture and sound until the next subtitle packet,
        // so never leave more than 250 ms without one, blank or not. In between
        // the full repeats, once a second for tuning and seeking, a tiny page
        // says that nothing changed. Start afresh well before the 30-second page
        // timeout ends a long caption.
        DisplaySet set = {0}, same = {0};
        for (int64_t t = from; t < until; t += 250) {
            int64_t age = (t - from) % 20000;
            if (!age) {
                av_free(set.data); av_free(same.data);
                set = encode(encoder, &sub);
                if (set.size > MAX_SET_BYTES) {
                    fprintf(stderr, "Left out a caption of %d bytes at %lld ms\n", set.size, (long long)from);
                    AVSubtitle none = {0};
                    av_free(set.data);
                    set = encode(encoder, &none);
                }
                same = (DisplaySet){0};
            } else if (!same.data) same = mark_repeat(&set);
            write_set(mux, stream, age % 1000 ? &same : &set, t, t + 250 < until ? t + 250 : until);
            emitted++;
        }
        av_free(set.data); av_free(same.data);
        avsubtitle_free(&sub);
    }
    AVSubtitle clear = {0};
    DisplaySet last = encode(encoder, &clear);
    write_set(mux, stream, &last, duration, duration + 1);
    av_free(last.data);
    check(av_write_trailer(mux), "finish subtitle cache");
    avio_closep(&mux->pb); avformat_free_context(mux); avcodec_free_context(&encoder);
    ass_free_track(track); ass_renderer_done(renderer); ass_library_done(library); free(times);
    fprintf(stderr, "Prepared %d DVB display sets\n", emitted + 1);
    return 0;
}
