pub mod seasonal;
pub mod snowballs;

pub const GRAIN: f32 = 12.0;
const WINDOW_GRAIN: f32 = 4.0;
pub const SNOW: usize = 0;
const POWDER_LIMIT: usize = 72;
const FALLING_SNOW_LIMIT: usize = 256;

pub const MIXED: usize = 4;
pub const RAIN: usize = 2;
pub const PALETTES: [[u32; 4]; 4] = [
    [0xe5f3ff, 0xffffff, 0xbddcff, 0xffffff],
    [0xffc46b, 0xe88b4b, 0xb65035, 0xf4a54b],
    [0x91c7fa, 0xaed8ff, 0xd2eeff, 0xc3deff],
    [0xfcbfdc, 0xffe0ee, 0xeb88b6, 0xfbc1d6],
];

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Ledge {
    pub window: Option<usize>,
    pub x: f32,
    pub y: f32,
    pub width: f32,
}

impl Ledge {
    pub fn spacing(self) -> f32 {
        if self.window.is_some() {
            WINDOW_GRAIN
        } else {
            GRAIN
        }
    }
}

#[derive(Clone, Copy)]
#[repr(C)]
pub struct Particle {
    pub x: f32,
    pub y: f32,
    pub size: f32,
    pub angle: f32,
    pub color: f32,
    pub kind: f32,
    speed: f32,
    drift: f32,
    landing_after_y: f32,
}

pub struct Pile {
    pub edge: Ledge,
    pub snow: Vec<f32>,
    sheltered: Vec<bool>,
    last_shift: Option<(f64, f32, f32)>,
}

impl Pile {
    fn new(edge: Ledge) -> Self {
        let columns = (edge.width / edge.spacing()).ceil() as usize;
        Self {
            edge,
            snow: vec![0.0; columns],
            sheltered: vec![false; columns],
            last_shift: None,
        }
    }

    fn move_to(&mut self, edge: Ledge) {
        let columns = (edge.width / edge.spacing()).ceil() as usize;
        self.snow.resize(columns, 0.0);
        self.sheltered.resize(columns, false);
        self.edge = edge;
    }

    fn shake(&mut self, edge: Ledge, now: f64, powder: &mut Vec<Particle>, random: &mut u32) {
        if self.edge.width != edge.width {
            self.last_shift = None;
            return;
        }
        let dx = edge.x - self.edge.x;
        let dy = edge.y - self.edge.y;
        let distance = dx.hypot(dy);
        if distance < 3.0 {
            return;
        }
        let previous = self.last_shift.replace((now, dx, dy));
        if let Some((then, px, py)) = previous {
            let last_distance = px.hypot(py);
            if now - then < 0.14
                && distance >= 8.0
                && last_distance >= 8.0
                && dx * px + dy * py < -0.55 * distance * last_distance
            {
                let shed = ((distance + last_distance) / 160.0).clamp(0.10, 0.45);
                self.fall(powder, random, shed, (px * 16.0).clamp(-360.0, 360.0));
                for depth in &mut self.snow {
                    *depth *= 1.0 - shed;
                }
            }
        }
    }

    pub fn set_shelter(&mut self, covered: impl Fn(f32) -> bool) {
        let spacing = self.edge.spacing();
        for (index, sheltered) in self.sheltered.iter_mut().enumerate() {
            let x = self.edge.x + ((index as f32 + 0.5) * spacing).min(self.edge.width - 0.5);
            *sheltered = covered(x);
        }
    }

    pub fn accepts(&self, x: f32) -> bool {
        x >= self.edge.x
            && x < self.edge.x + self.edge.width
            && self
                .sheltered
                .get(((x - self.edge.x) / self.edge.spacing()) as usize)
                == Some(&false)
    }

    fn land(&mut self, particle: Particle, limit: f32) {
        let index = ((particle.x - self.edge.x) / self.edge.spacing()) as usize;
        if index >= self.snow.len() {
            return;
        }
        let amount = 0.4 + particle.size * 0.55;
        let start = index.saturating_sub(1);
        let end = (index + 2).min(self.snow.len());
        for i in start..end {
            if self.sheltered[i] {
                continue;
            }
            let addition = if i == index { amount } else { amount * 0.48 };
            let capacity = match self.edge.window {
                Some(id) if particle.kind as usize == SNOW => window_capacity(id, i).min(limit),
                _ => limit,
            };
            self.snow[i] = (self.snow[i] + addition).min(capacity);
        }
    }

    fn fall(&self, powder: &mut Vec<Particle>, random: &mut u32, fraction: f32, drift: f32) {
        let stride = self.snow.len().div_ceil(48).max(1);
        let spacing = self.edge.spacing();
        for (group, columns) in self.snow.chunks(stride).enumerate() {
            let start = group * stride;
            let peak = columns
                .iter()
                .enumerate()
                .filter(|(index, _)| !self.sheltered[start + index])
                .max_by(|(_, a), (_, b)| a.total_cmp(b));
            let Some((index, &depth)) = peak.filter(|(_, depth)| **depth > 0.4) else {
                continue;
            };
            let x =
                self.edge.x + (((start + index) as f32 + 0.5) * spacing).min(self.edge.width - 0.5);
            for layer in 0..(depth * fraction / 4.0).ceil() as usize {
                if powder.len() >= FALLING_SNOW_LIMIT {
                    return;
                }
                powder.push(Particle {
                    x: x + sample(random) * 7.0 - 3.5,
                    y: self.edge.y - (layer as f32 + 0.5) * 4.0,
                    size: 1.1 + sample(random) * 2.6,
                    angle: 0.0,
                    color: 1.0,
                    kind: SNOW as f32,
                    speed: 16.0 + sample(random) * 48.0,
                    drift: drift + sample(random) * 42.0 - 21.0,
                    landing_after_y: self.edge.y + 1.0,
                });
            }
        }
    }
}

fn window_capacity(id: usize, column: usize) -> f32 {
    let ridge = |index: usize| {
        let word = (id as u32).wrapping_add((index as u32).wrapping_mul(0x9e3779b9));
        let mixed = (word ^ (word >> 16)).wrapping_mul(0x7feb352d);
        ((mixed >> 24) as f32 / 255.0).powi(2)
    };
    let t = (column % 20) as f32 / 20.0;
    let left = ridge(column / 20);
    let right = ridge(column / 20 + 1);
    // Keep uneven drifts and narrow troughs after the window fills up.
    1.6 + (left + (right - left) * t * t * (3.0 - 2.0 * t)) * 12.4
}

#[derive(Clone, Copy)]
pub struct Frame {
    pub dt: f32,
    pub mode: usize,
    pub intensity: f32,
    pub accumulate: bool,
    pub ground: bool,
    pub melt: bool,
    pub pointer: Option<(f32, f32)>,
}

#[derive(Clone, Copy)]
struct CursorWake {
    x: f32,
    y: f32,
    from_x: f32,
    from_y: f32,
    speed: f32,
    vx: f32,
    vy: f32,
}

impl CursorWake {
    fn distance_squared(self, x: f32, y: f32) -> f32 {
        let dx = self.x - self.from_x;
        let dy = self.y - self.from_y;
        let length_squared = dx * dx + dy * dy;
        let portion = (((x - self.from_x) * dx + (y - self.from_y) * dy)
            / length_squared.max(0.01))
        .clamp(0.0, 1.0);
        (x - (self.from_x + portion * dx)).powi(2) + (y - (self.from_y + portion * dy)).powi(2)
    }
}

pub struct Engine {
    pub width: f32,
    pub height: f32,
    pub particles: Vec<Particle>,
    pub powder: Vec<Particle>,
    pub ground: Pile,
    pub ledges: Vec<Pile>,
    random: u32,
    mode: usize,
    last_pointer: Option<(f32, f32)>,
    cursor_velocity: (f32, f32),
    elapsed: f64,
}

impl Engine {
    pub fn new(width: f32, height: f32, seed: u32) -> Self {
        Self {
            width,
            height,
            particles: Vec::with_capacity(640),
            powder: Vec::with_capacity(FALLING_SNOW_LIMIT),
            ground: Pile::new(Ledge {
                window: None,
                x: 0.0,
                y: height,
                width,
            }),
            ledges: Vec::new(),
            random: seed.max(1),
            mode: SNOW,
            last_pointer: None,
            cursor_velocity: (0.0, 0.0),
            elapsed: 0.0,
        }
    }

    pub fn reset(&mut self) {
        self.particles.clear();
        self.clear_piles();
    }

    pub fn clear_piles(&mut self) {
        self.powder.clear();
        self.ground.snow.fill(0.0);
        for pile in &mut self.ledges {
            pile.snow.fill(0.0);
        }
    }

    pub fn set_ledges(&mut self, edges: Vec<Ledge>, drop_window: impl Fn(usize) -> bool) {
        if self
            .ledges
            .iter()
            .map(|pile| pile.edge)
            .eq(edges.iter().copied())
        {
            return;
        }
        let mut old = std::mem::take(&mut self.ledges);
        self.ledges = edges
            .into_iter()
            .map(|edge| {
                if let Some(index) = old.iter().position(|pile| {
                    pile.edge == edge || edge.window.is_some() && edge.window == pile.edge.window
                }) {
                    let mut pile = old.swap_remove(index);
                    if self.mode == SNOW && edge.window.is_some() {
                        pile.shake(edge, self.elapsed, &mut self.powder, &mut self.random);
                    }
                    pile.move_to(edge);
                    pile
                } else {
                    Pile::new(edge)
                }
            })
            .collect();
        if self.mode == SNOW {
            for pile in old {
                if pile.edge.window.is_some_and(&drop_window) {
                    pile.fall(&mut self.powder, &mut self.random, 1.0, 0.0);
                }
            }
        }
    }

    fn cursor_wake(&mut self, pointer: Option<(f32, f32)>, dt: f32) -> Option<CursorWake> {
        let last = std::mem::replace(&mut self.last_pointer, pointer);
        let (Some((x, y)), Some((previous_x, previous_y))) = (pointer, last) else {
            self.cursor_velocity = (0.0, 0.0);
            return None;
        };
        let dx = x - previous_x;
        let dy = y - previous_y;
        let distance = dx.hypot(dy);
        if distance > 310.0 {
            self.cursor_velocity = (0.0, 0.0);
            return None;
        }
        let interval = dt.max(distance / 1400.0).max(0.001);
        let follow = 1.0 - (-18.0 * dt).exp();
        let (vx, vy) = &mut self.cursor_velocity;
        *vx += (dx / interval - *vx) * follow;
        *vy += (dy / interval - *vy) * follow;
        (distance >= 0.25 || vx.hypot(*vy) >= 30.0).then_some(CursorWake {
            x,
            y,
            from_x: previous_x,
            from_y: previous_y,
            speed: distance / interval,
            vx: *vx,
            vy: *vy,
        })
    }

    pub fn step(&mut self, frame: Frame) {
        let dt = frame.dt.clamp(0.0, 0.08);
        self.elapsed += f64::from(dt);
        if frame.mode != self.mode {
            self.mode = frame.mode;
            self.reset();
        }
        let accumulate = frame.accumulate && frame.mode != RAIN;
        let wake = self.cursor_wake(frame.pointer, dt);
        let floor = if accumulate && frame.ground {
            self.ground.edge.y
        } else {
            self.height
        };
        let density = 0.025 + frame.intensity.clamp(1.0, 100.0) * 0.0032;
        let target = ((self.width * self.height).sqrt() * density)
            .round()
            .min(640.0) as usize;
        self.particles.truncate(target);
        while self.particles.len() < target {
            let particle =
                new_particle(&mut self.random, self.width, self.height, frame.mode, true);
            self.particles.push(particle);
        }
        for particle in &mut self.particles {
            let rain = particle.kind as usize == RAIN;
            let old_y = particle.y;
            particle.angle += dt * (0.65 + particle.size * 0.25);
            particle.x +=
                (particle.angle.sin() * (9.0 + particle.size * 2.0) + particle.drift) * dt;
            particle.y += particle.speed * dt * if rain { 4.5 } else { 1.0 };
            if let Some(CursorWake { x, y, vx, vy, .. }) = wake {
                let dx = particle.x - x;
                let dy = particle.y - y;
                let distance_sq = dx * dx + dy * dy;
                if distance_sq < 86.0 * 86.0 {
                    let force = (1.0 - distance_sq.sqrt() / 86.0).powi(2) * 0.7 * dt;
                    particle.x += vx * force;
                    particle.y += vy * force;
                }
            }
            if particle.x < -12.0 {
                particle.x = self.width + 10.0;
            } else if particle.x > self.width + 12.0 {
                particle.x = -10.0;
            }
            if accumulate && !rain {
                if let Some(ledge) = self
                    .ledges
                    .iter_mut()
                    .filter(|pile| {
                        let edge = pile.edge;
                        old_y <= edge.y && particle.y >= edge.y && pile.accepts(particle.x)
                    })
                    .min_by(|a, b| a.edge.y.total_cmp(&b.edge.y))
                {
                    ledge.land(*particle, 18.0);
                    *particle =
                        new_particle(&mut self.random, self.width, self.height, frame.mode, false);
                    continue;
                }
            }
            if particle.y
                > if accumulate && !rain {
                    floor
                } else {
                    self.height + 24.0
                }
            {
                if accumulate
                    && frame.ground
                    && !rain
                    && particle.x >= 0.0
                    && particle.x < self.width
                {
                    self.ground.land(*particle, 35.0);
                }
                *particle =
                    new_particle(&mut self.random, self.width, self.height, frame.mode, false);
            }
        }

        let powder = &mut self.powder;
        powder.retain_mut(|flake| {
            let old_y = flake.y;
            flake.speed += 310.0 * dt;
            flake.drift *= (-1.6 * dt).exp();
            flake.x += flake.drift * dt;
            flake.y += flake.speed * dt;
            let landing = self
                .ledges
                .iter_mut()
                .chain(frame.ground.then_some(&mut self.ground))
                .filter(|pile| {
                    let edge = pile.edge;
                    accumulate
                        && old_y <= edge.y
                        && edge.y <= flake.y
                        && edge.y >= flake.landing_after_y
                        && pile.accepts(flake.x)
                })
                .min_by(|a, b| a.edge.y.total_cmp(&b.edge.y));
            if let Some(pile) = landing {
                pile.land(*flake, if pile.edge.y == floor { 35.0 } else { 18.0 });
                return false;
            }
            flake.y < self.height + 16.0 && flake.x >= -16.0 && flake.x < self.width + 16.0
        });

        for (index, pile) in std::iter::once(&mut self.ground)
            .chain(self.ledges.iter_mut())
            .enumerate()
        {
            if !accumulate || (index == 0 && !frame.ground) {
                pile.snow.fill(0.0);
                continue;
            }
            let near_pile = wake.filter(|wake| {
                frame.mode == SNOW
                    && wake.speed >= 35.0
                    && wake.y.min(wake.from_y) <= pile.edge.y + 25.0
                    && wake.y.max(wake.from_y) >= pile.edge.y - 60.0
            });
            let spacing = pile.edge.spacing();
            for (index, depth) in pile.snow.iter_mut().enumerate() {
                let melt = if frame.melt {
                    0.12 + *depth * 0.038
                } else {
                    0.0
                };
                *depth = (*depth - dt * melt).max(0.0);
                if let Some(wake) = near_pile {
                    let x =
                        pile.edge.x + ((index as f32 + 0.5) * spacing).min(pile.edge.width - 0.5);
                    let y = pile.edge.y - *depth * 0.7;
                    let distance_sq = wake.distance_squared(x, y);
                    if *depth >= 0.32 && !pile.sheltered[index] && distance_sq < 28.0 * 28.0 {
                        let weight = 1.0 - distance_sq.sqrt() / 28.0;
                        let push = weight * wake.speed;
                        let fast = wake.speed >= 450.0;
                        let lifted = if fast {
                            *depth * (weight * 1.8).min(1.0)
                        } else {
                            (push * dt * 0.38).min(2.0).min(*depth)
                        };
                        if lifted >= 0.30 {
                            *depth -= lifted;
                            if powder.len() >= POWDER_LIMIT {
                                continue;
                            }
                            powder.push(Particle {
                                x: x + sample(&mut self.random) * 7.0 - 3.5,
                                y: y + sample(&mut self.random) * 3.0 - 1.5,
                                size: 1.0 + lifted.sqrt() * 0.85,
                                angle: 0.0,
                                color: 1.0,
                                kind: SNOW as f32,
                                speed: (wake.vy * 0.10 - 50.0 - push * 0.14).min(-30.0),
                                drift: wake.vx * 0.36 + sample(&mut self.random) * 24.0 - 12.0,
                                // Snow brushed off a window can settle on a lower surface.
                                landing_after_y: if fast || pile.edge.window.is_some() {
                                    pile.edge.y + 1.0
                                } else {
                                    0.0
                                },
                            });
                        }
                    }
                }
            }
        }
    }
}

fn sample(state: &mut u32) -> f32 {
    let mut x = *state;
    x ^= x << 13;
    x ^= x >> 17;
    x ^= x << 5;
    *state = x;
    (x >> 8) as f32 / 16_777_216.0
}

fn new_particle(random: &mut u32, width: f32, height: f32, mode: usize, spread: bool) -> Particle {
    let x = sample(random) * (width + 24.0) - 12.0;
    let y = if spread {
        sample(random) * height
    } else {
        -14.0
    };
    let depth = sample(random);
    Particle {
        x,
        y,
        size: 0.85 + depth * depth * 3.4,
        angle: sample(random) * std::f32::consts::TAU,
        color: (sample(random) * 4.0).floor(),
        kind: if mode == MIXED {
            (sample(random) * 4.0).floor()
        } else {
            mode as f32
        },
        speed: 20.0 + depth * 62.0,
        drift: sample(random) * 14.0 - 7.0,
        landing_after_y: 0.0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn window() -> Ledge {
        Ledge {
            window: Some(1),
            x: 24.0,
            y: 120.0,
            width: 144.0,
        }
    }

    #[test]
    fn a_fast_swipe_clears_the_path_between_frames() {
        let mut engine = Engine::new(360.0, 180.0, 52);
        engine.ground.snow.fill(16.0);
        let mut frame = Frame {
            dt: 1.0 / 30.0,
            mode: SNOW,
            intensity: 1.0,
            accumulate: true,
            ground: true,
            melt: false,
            pointer: Some((44.0, 170.0)),
        };
        engine.step(frame);
        frame.pointer = Some((188.0, 170.0));
        engine.step(frame);
        assert!(engine.ground.snow[6..14].iter().all(|&depth| depth < 0.1));
        assert!(engine.ground.snow[23..].iter().all(|&depth| depth >= 16.0));
        assert!(!engine.powder.is_empty());
        let old_depth = engine.ground.snow[18];
        engine.step(frame);
        assert!(engine.ground.snow[18] >= old_depth);
    }

    #[test]
    fn saturated_window_snow_has_separate_crests_and_troughs() {
        let edge = Ledge {
            width: 1100.0,
            ..window()
        };
        let mut pile = Pile::new(edge);
        let mut random = 52;
        let mut flake = new_particle(&mut random, edge.width, 200.0, SNOW, false);
        for i in 0..pile.snow.len() {
            flake.x = edge.x + ((i as f32 + 0.5) * edge.spacing()).min(edge.width - 0.5);
            for _ in 0..60 {
                pile.land(flake, 18.0);
            }
        }
        assert!(pile.snow.iter().filter(|&&height| height < 4.0).count() > 5);
        assert!(pile.snow.iter().filter(|&&height| height > 8.0).count() > 5);
        let mut engine = Engine::new(1200.0, 240.0, 123);
        engine.ledges.push(pile);
        engine.set_ledges(
            vec![Ledge {
                x: edge.x + 120.0,
                ..edge
            }],
            |_| false,
        );
        assert!(engine.powder.is_empty());
        engine.set_ledges(
            vec![Ledge {
                x: edge.x + 150.0,
                ..edge
            }],
            |_| false,
        );
        assert!(engine.powder.is_empty());
        engine.set_ledges(
            vec![Ledge {
                x: edge.x + 125.0,
                ..edge
            }],
            |_| false,
        );
        assert!(!engine.powder.is_empty());
    }

    #[test]
    fn a_moved_window_keeps_snow_until_it_is_hidden() {
        let mut engine = Engine::new(240.0, 200.0, 123);
        engine.set_ledges(vec![window()], |_| false);
        engine.ledges[0].snow.fill(10.0);

        let moved = Ledge {
            x: 48.0,
            y: 100.0,
            ..window()
        };
        engine.set_ledges(vec![moved], |_| false);
        assert!(engine.ledges[0].snow.iter().all(|&depth| depth == 10.0));
        engine.ledges[0].set_shelter(|x| x < 96.0);
        assert!(engine.powder.is_empty());

        engine.set_ledges(Vec::new(), |id| id == 1);
        assert!(!engine.powder.is_empty());
        assert!(engine
            .powder
            .iter()
            .all(|flake| flake.x > 92.0 && flake.y < moved.y && flake.speed > 0.0));
        let start = engine.powder[0].y;
        engine.step(Frame {
            dt: 1.0 / 30.0,
            mode: SNOW,
            intensity: 30.0,
            accumulate: false,
            ground: false,
            melt: false,
            pointer: None,
        });
        assert!(engine.powder[0].y > start);

        engine.clear_piles();
        engine.set_ledges(vec![moved], |_| false);
        engine.ledges[0].snow.fill(10.0);
        engine.set_ledges(Vec::new(), |_| false);
        assert!(engine.powder.is_empty());
    }

    #[test]
    fn a_moving_pointer_sweeps_only_exposed_window_snow() {
        let mut engine = Engine::new(240.0, 200.0, 321);
        engine.set_ledges(vec![window()], |_| false);
        engine.ledges[0].snow.fill(10.0);
        engine.ledges[0].set_shelter(|x| x < 106.0);
        let mut frame = Frame {
            dt: 1.0 / 30.0,
            mode: SNOW,
            intensity: 1.0,
            accumulate: true,
            ground: false,
            melt: false,
            pointer: Some((72.0, 110.0)),
        };
        engine.step(frame);
        engine.step(frame);
        assert!(engine.powder.is_empty());

        frame.pointer = Some((112.0, 110.0));
        engine.step(frame);
        assert!(!engine.powder.is_empty());
        assert!(engine.powder.iter().all(|flake| flake.x >= 102.5
            && flake.speed < 0.0
            && flake.landing_after_y > window().y));
        assert!(engine.ledges[0]
            .snow
            .iter()
            .zip(&engine.ledges[0].sheltered)
            .all(|(&depth, &covered)| !covered || depth == 10.0));
    }
}

#[cfg(target_arch = "wasm32")]
mod wasm {
    use super::*;

    #[no_mangle]
    pub extern "C" fn weather_decoration(mode: usize) -> *const u32 {
        seasonal::decoration(mode).map_or(std::ptr::null(), |pixels| pixels.as_ptr())
    }
    #[no_mangle]
    pub extern "C" fn weather_decoration_width() -> usize {
        seasonal::WIDTH
    }
    #[no_mangle]
    pub extern "C" fn weather_decoration_height() -> usize {
        seasonal::HEIGHT
    }
    #[no_mangle]
    pub extern "C" fn weather_sparks(time: f32, output: &mut [[f32; 4]; seasonal::SPARK_COUNT]) {
        for (index, point) in output.iter_mut().enumerate() {
            *point = seasonal::spark(time, index);
        }
    }
    #[no_mangle]
    pub extern "C" fn weather_spark_count() -> usize {
        seasonal::SPARK_COUNT
    }
    #[no_mangle]
    pub extern "C" fn weather_spark_buffer() -> *mut [[f32; 4]; seasonal::SPARK_COUNT] {
        static mut SCRATCH: [[f32; 4]; seasonal::SPARK_COUNT] = [[0.0; 4]; seasonal::SPARK_COUNT];
        &raw mut SCRATCH
    }

    #[no_mangle]
    pub extern "C" fn weather_new(width: f32, height: f32, seed: u32) -> *mut Engine {
        Box::into_raw(Box::new(Engine::new(width, height, seed)))
    }
    #[no_mangle]
    pub unsafe extern "C" fn weather_free(engine: *mut Engine) {
        drop(Box::from_raw(engine));
    }
    #[no_mangle]
    pub unsafe extern "C" fn weather_reset(engine: &mut Engine) {
        engine.clear_piles();
    }
    #[no_mangle]
    pub unsafe extern "C" fn weather_step(
        engine: &mut Engine,
        dt: f32,
        mode: usize,
        intensity: f32,
        flags: u32,
        x: f32,
        y: f32,
    ) -> usize {
        engine.step(Frame {
            dt,
            mode,
            intensity,
            accumulate: flags & 1 != 0,
            ground: flags & 1 != 0,
            melt: flags & 2 != 0,
            pointer: (flags & 4 != 0).then_some((x, y)),
        });
        engine.particles.len()
    }
    #[no_mangle]
    pub unsafe extern "C" fn weather_particles(engine: &Engine) -> *const Particle {
        engine.particles.as_ptr()
    }
    #[no_mangle]
    pub unsafe extern "C" fn weather_powder_count(engine: &Engine) -> usize {
        engine.powder.len()
    }
    #[no_mangle]
    pub unsafe extern "C" fn weather_powder(engine: &Engine) -> *const Particle {
        engine.powder.as_ptr()
    }
    #[no_mangle]
    pub unsafe extern "C" fn weather_ground(engine: &Engine) -> *const f32 {
        engine.ground.snow.as_ptr()
    }
}
