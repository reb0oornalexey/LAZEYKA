use std::{io::Cursor, sync::OnceLock};

pub const WIDTH: usize = 132;
pub const HEIGHT: usize = 170;
pub const NEW_YEAR: usize = 4;
pub const HALLOWEEN: usize = 5;

pub fn holiday_for_date(holiday: usize, automatic: bool, month: u32, day: u32) -> usize {
    if holiday != 0 || !automatic {
        return holiday;
    }
    match (month, day) {
        (12, 20..=31) | (1, 1..=8) => NEW_YEAR,
        (10, 30..=31) | (11, 1) => HALLOWEEN,
        _ => holiday,
    }
}

pub fn decoration(mode: usize) -> Option<&'static [u32]> {
    static TREE: OnceLock<Vec<u32>> = OnceLock::new();
    static PUMPKIN: OnceLock<Vec<u32>> = OnceLock::new();
    match mode {
        NEW_YEAR => Some(TREE.get_or_init(tree)),
        HALLOWEEN => Some(PUMPKIN.get_or_init(halloween)),
        _ => None,
    }
}

// All renderers use the same small premultiplied sprite. Antialias it once on
// first use instead of rasterizing the ornaments on every frame.
struct Art(Vec<u32>);

impl Art {
    fn new() -> Self {
        Self(vec![0; WIDTH * HEIGHT])
    }

    fn shape(
        &mut self,
        bounds: [i32; 4],
        color: u32,
        alpha: u32,
        contains: impl Fn(f32, f32) -> bool,
    ) {
        let [left, top, right, bottom] = bounds;
        for y in top.max(0)..bottom.min(HEIGHT as i32) {
            for x in left.max(0)..right.min(WIDTH as i32) {
                let mut covered = 0;
                for dy in [0.25, 0.75] {
                    for dx in [0.25, 0.75] {
                        covered += u32::from(contains(x as f32 + dx, y as f32 + dy));
                    }
                }
                if covered != 0 {
                    let a = alpha * covered / 4;
                    let src = premultiply(color, a);
                    let pixel = &mut self.0[y as usize * WIDTH + x as usize];
                    *pixel = over(src, *pixel);
                }
            }
        }
    }

    fn oval(&mut self, x: f32, y: f32, rx: f32, ry: f32, color: u32, alpha: u32) {
        self.shape(
            [
                (x - rx).floor() as i32,
                (y - ry).floor() as i32,
                (x + rx).ceil() as i32,
                (y + ry).ceil() as i32,
            ],
            color,
            alpha,
            |px, py| ((px - x) / rx).powi(2) + ((py - y) / ry).powi(2) <= 1.0,
        );
    }

    fn polygon(&mut self, points: &[(f32, f32)], color: u32, alpha: u32) {
        let (mut left, mut top) = (WIDTH as f32, HEIGHT as f32);
        let (mut right, mut bottom) = (0.0_f32, 0.0_f32);
        for &(x, y) in points {
            left = left.min(x);
            right = right.max(x);
            top = top.min(y);
            bottom = bottom.max(y);
        }
        self.shape(
            [
                left.floor() as i32,
                top.floor() as i32,
                right.ceil() as i32,
                bottom.ceil() as i32,
            ],
            color,
            alpha,
            |x, y| {
                let mut inside = false;
                let mut previous = points[points.len() - 1];
                for &current in points {
                    if (current.1 > y) != (previous.1 > y)
                        && x < (previous.0 - current.0) * (y - current.1) / (previous.1 - current.1)
                            + current.0
                    {
                        inside = !inside;
                    }
                    previous = current;
                }
                inside
            },
        );
    }

    fn rect(&mut self, rect: [i32; 4], color: u32) {
        self.shape(rect, color, 255, |_, _| true);
    }

    fn image(&mut self, bitmap: &[u32], width: usize, left: usize, top: usize) {
        for (row, pixels) in bitmap.chunks_exact(width).enumerate() {
            for (col, &value) in pixels.iter().enumerate() {
                let dst = &mut self.0[(top + row) * WIDTH + left + col];
                *dst = over(value, *dst);
            }
        }
    }
}

// Decode art once at the size of the decorative layer, with premultiplied
// samples to retain sharp transparent edges down to small sidebar sizes.
pub fn fit_png(bytes: &[u8], width: usize, height: usize) -> Option<Vec<u32>> {
    let mut decoder = png::Decoder::new(Cursor::new(bytes));
    decoder.set_transformations(
        png::Transformations::normalize_to_color8() | png::Transformations::ALPHA,
    );
    let mut reader = decoder.read_info().ok()?;
    let mut raw = vec![0; reader.output_buffer_size()?.min(4 * 1024 * 1024)];
    let image = reader.next_frame(&mut raw).ok()?;
    if image.color_type != png::ColorType::Rgba {
        return None;
    }
    let (old_w, old_h) = (image.width as usize, image.height as usize);
    let scale = (width as f32 / old_w as f32).min(height as f32 / old_h as f32);
    let w = (old_w as f32 * scale).round().clamp(1.0, width as f32) as usize;
    let h = (old_h as f32 * scale).round().clamp(1.0, height as f32) as usize;
    let mut output = vec![0; width * height];
    for y in 0..h {
        for x in 0..w {
            let sx =
                ((x as f32 + 0.5) * old_w as f32 / w as f32 - 0.5).clamp(0.0, old_w as f32 - 1.0);
            let sy =
                ((y as f32 + 0.5) * old_h as f32 / h as f32 - 0.5).clamp(0.0, old_h as f32 - 1.0);
            let x0 = sx.floor() as usize;
            let y0 = sy.floor() as usize;
            let mut pixel = [0.0; 4];
            for (sample_y, wy) in [
                (y0, 1.0 - sy.fract()),
                ((y0 + 1).min(old_h - 1), sy.fract()),
            ] {
                for (sample_x, wx) in [
                    (x0, 1.0 - sx.fract()),
                    ((x0 + 1).min(old_w - 1), sx.fract()),
                ] {
                    let at = (sample_y * old_w + sample_x) * 4;
                    let alpha = f32::from(raw[at + 3]);
                    let weight = wx * wy;
                    for channel in 0..3 {
                        pixel[channel] += f32::from(raw[at + channel]) * alpha / 255.0 * weight;
                    }
                    pixel[3] += alpha * weight;
                }
            }
            output[(height - h + y) * width + (width - w) / 2 + x] = pixel
                .into_iter()
                .zip([16, 8, 0, 24])
                .fold(0, |color, (value, shift)| {
                    color | ((value.round() as u32) << shift)
                });
        }
    }
    Some(output)
}

pub fn premultiply(color: u32, alpha: u32) -> u32 {
    let b = (color & 255) * alpha / 255;
    let g = ((color >> 8) & 255) * alpha / 255;
    let r = ((color >> 16) & 255) * alpha / 255;
    (alpha << 24) | (r << 16) | (g << 8) | b
}

pub fn scale_alpha(color: u32, opacity: u32) -> u32 {
    let rb = ((color & 0x00ff00ff) * opacity / 256) & 0x00ff00ff;
    let ag = ((((color >> 8) & 0x00ff00ff) * opacity / 256) & 0x00ff00ff) << 8;
    rb | ag
}

pub fn over(front: u32, back: u32) -> u32 {
    if back == 0 || front >= 0xff000000 {
        return front;
    }
    // Both colors are premultiplied. Multiplication by the complement of the
    // front alpha can be done without unpacking every color channel.
    front + scale_alpha(back, 256 - (front >> 24))
}

fn tree() -> Vec<u32> {
    let mut art = Art::new();
    art.oval(66.0, 159.0, 61.0, 8.0, 0x9ebad0, 50);
    art.oval(64.0, 155.0, 56.0, 8.0, 0xc3deed, 175);
    art.oval(72.0, 153.0, 48.0, 7.0, 0xe9f7fc, 245);
    art.rect([60, 127, 72, 152], 0x7d4a39);
    art.rect([61, 128, 65, 151], 0xb47c58);
    for (level, (top, half, depth)) in [
        (86.0, 51.0, 53.0),
        (65.0, 43.0, 53.0),
        (46.0, 35.0, 49.0),
        (30.0, 25.0, 39.0),
        (16.0, 16.0, 29.0),
    ]
    .into_iter()
    .enumerate()
    {
        let base = top + depth;
        let x = 65.0;
        art.polygon(
            &[
                (x, top),
                (x + half * 0.31, top + depth * 0.55),
                (x + half, base - 4.0),
                (x + half * 0.63, base + 2.0),
                (x + half * 0.24, base - 1.0),
                (x + 3.0, base + 5.0),
                (x - half * 0.36, base + 1.0),
                (x - half * 0.76, base + 2.0),
                (x - half, base - 4.0),
                (x - half * 0.42, top + depth * 0.59),
            ],
            [0x125044, 0x166150, 0x176653, 0x207961, 0x23886b][level],
            255,
        );
        art.polygon(
            &[
                (x, top + 2.0),
                (x + half * 0.18, top + depth * 0.68),
                (x + half * 0.71, base - 3.0),
                (x - half * 0.15, base),
                (x - half * 0.86, base - 5.0),
                (x - half * 0.38, top + depth * 0.58),
            ],
            0x449471,
            165,
        );
        art.polygon(
            &[
                (x - half * 0.84, base - 6.0),
                (x - half * 0.35, base - 9.0),
                (x - 3.0, base - 6.0),
                (x + half * 0.34, base - 6.0),
                (x + half * 0.79, base - 8.0),
                (x + half * 0.6, base - 3.0),
                (x + half * 0.29, base - 2.0),
                (x - 4.0, base - 3.0),
                (x - half * 0.41, base - 4.0),
            ],
            0xe0f3f5,
            194,
        );
    }
    for (i, &(x, y, half)) in [
        (65.0, 52.0, 11.0),
        (64.0, 75.0, 23.0),
        (65.0, 98.0, 33.0),
        (66.0, 124.0, 43.0),
    ]
    .iter()
    .enumerate()
    {
        let bulbs = 5 + i * 3;
        for j in 0..bulbs {
            let t = j as f32 / (bulbs - 1) as f32 * 2.0 - 1.0;
            let py = y + (1.0 - t * t) * (4.0 + i as f32);
            art.oval(
                x + t * half,
                py,
                1.6,
                1.6,
                [0xffda78, 0xffa587, 0x9ae5ed][(i + j) % 3],
                255,
            );
        }
    }
    for (x, y, color) in [
        (56.0, 47.0, 0xe45b67),
        (73.0, 60.0, 0xf6b441),
        (49.0, 68.0, 0x53c1d1),
        (59.0, 90.0, 0xfb6a7a),
        (81.0, 88.0, 0x67c7c9),
        (33.0, 109.0, 0xf4bc55),
        (52.0, 111.0, 0xb8a7f9),
        (73.0, 115.0, 0xef6375),
        (95.0, 112.0, 0xf6bf58),
        (45.0, 133.0, 0xec7a70),
        (84.0, 136.0, 0x79c6e7),
    ] {
        art.oval(x, y, 3.9, 4.5, 0x1e4a43, 210);
        art.oval(x, y - 0.8, 3.4, 3.7, color, 255);
        art.oval(x - 1.0, y - 2.0, 1.2, 1.1, 0xffffff, 170);
    }
    if let Some(logo) = fit_png(
        include_bytes!("../../../src/renderer/src/assets/logo.png"),
        26,
        26,
    ) {
        art.image(&logo, 26, 52, 1);
    }
    for (x, y, w, h, color, ribbon) in [
        (24, 144, 23, 16, 0xd55d65, 0xffd776),
        (85, 140, 23, 17, 0x6287c3, 0xe2ebff),
        (101, 151, 21, 13, 0xd29942, 0xfcf1cd),
        (34, 153, 20, 12, 0x44877c, 0xe6efe5),
    ] {
        let center = x + w / 2;
        art.rect([x, y, x + w, y + h], color);
        art.rect([x + 1, y + h - 2, x + w, y + h], 0x364b52);
        art.rect([center - 2, y, center + 2, y + h], ribbon);
        art.rect([x, y + 3, x + w, y + 5], ribbon);
        art.oval((center - 3) as f32, (y - 1) as f32, 3.1, 1.9, ribbon, 255);
        art.oval((center + 3) as f32, (y - 1) as f32, 3.1, 1.9, ribbon, 255);
    }
    art.0
}

fn halloween() -> Vec<u32> {
    let mut art = Art::new();
    art.oval(67.0, 158.0, 51.0, 7.0, 0xa87af8, 60);
    art.polygon(
        &[
            (24.0, 133.0),
            (22.0, 108.0),
            (25.0, 89.0),
            (42.0, 82.0),
            (57.0, 88.0),
            (63.0, 108.0),
            (62.0, 139.0),
            (52.0, 131.0),
            (43.0, 141.0),
            (34.0, 133.0),
            (25.0, 141.0),
        ],
        0xc9bbfa,
        230,
    );
    art.oval(42.0, 98.0, 19.0, 15.0, 0xe0d4ff, 225);
    art.oval(37.0, 100.0, 2.4, 3.6, 0x493464, 255);
    art.oval(48.0, 101.0, 2.4, 3.6, 0x493464, 255);
    art.rect([78, 113, 84, 125], 0x647335);
    art.oval(80.0, 139.0, 30.0, 22.0, 0xcc6029, 255);
    art.oval(72.0, 139.0, 16.0, 20.0, 0xee8037, 255);
    art.oval(87.0, 140.0, 14.0, 21.0, 0xfd9946, 255);
    art.polygon(
        &[(63.0, 138.0), (72.0, 127.0), (77.0, 138.0)],
        0x6d322d,
        255,
    );
    art.polygon(
        &[(84.0, 138.0), (93.0, 127.0), (98.0, 138.0)],
        0x6d322d,
        255,
    );
    art.polygon(
        &[
            (63.0, 144.0),
            (71.0, 147.0),
            (75.0, 144.0),
            (79.0, 148.0),
            (85.0, 145.0),
            (90.0, 147.0),
            (99.0, 143.0),
            (93.0, 151.0),
            (84.0, 154.0),
            (72.0, 152.0),
        ],
        0xffdd85,
        255,
    );
    art.0
}

pub fn lean(time: f32, near_cursor: bool) -> f32 {
    (time * 1.55).sin() * if near_cursor { 5.5 } else { 2.1 }
}

pub const SPARK_COLORS: [u32; 3] = [0xffcf79, 0xf4a0ca, 0x9addef];
pub const SPARK_COUNT: usize = 24;

pub fn spark(time: f32, index: usize) -> [f32; 4] {
    let cycle = (time / 8.0).floor() as u32;
    let age = time % 8.0 - 1.4;
    if !(0.0..1.55).contains(&age) {
        return [0.0; 4];
    }
    let origin_x = [0.70, 0.83, 0.58][cycle as usize % 3];
    let origin_y = [0.18, 0.24, 0.15][cycle as usize % 3];
    let angle = index as f32 * std::f32::consts::TAU / SPARK_COUNT as f32 + cycle as f32 * 0.7;
    let radius = (age / 1.55).sqrt() * (0.014 + (index % 5) as f32 * 0.006);
    [
        origin_x + angle.cos() * radius,
        origin_y + angle.sin() * radius * 1.65 + age * age * 0.012,
        (1.0 - age / 1.55) * 0.68,
        ((index + cycle as usize) % 3) as f32,
    ]
}
