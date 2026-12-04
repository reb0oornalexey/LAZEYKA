use std::collections::VecDeque;

const FLIGHT: f32 = 0.38;
const WINDUP: f32 = 0.38;
const RETURN_FLIGHT: f32 = 0.48;
const SPLASH: f32 = 0.28;
const MAX_THROWS: usize = 8;

#[derive(Clone, Copy, Debug, Default)]
pub struct Point {
    pub x: f32,
    pub y: f32,
}

impl Point {
    fn arc(self, to: Self, progress: f32, rise: f32) -> Self {
        Self {
            x: self.x + (to.x - self.x) * progress,
            y: self.y + (to.y - self.y) * progress - 4.0 * rise * progress * (1.0 - progress),
        }
    }
}

struct Flight {
    from: Point,
    aim: Point,
    age: f32,
}

struct Reply {
    aim: Point,
    from: Option<Point>,
    age: f32,
}

#[derive(Clone, Copy)]
pub struct Pose {
    pub feet: Point,
    pub step: f32,
    pub direction: f32,
    pub recoil: f32,
    pub scale: f32,
    pub winding: f32,
}

impl Pose {
    pub fn hand(self) -> Point {
        Point {
            x: self.feet.x + self.direction * (24.0 - self.winding * 19.0) * self.scale,
            y: self.feet.y - (40.0 + self.winding * 18.0) * self.scale,
        }
    }

    fn contains(self, point: Point) -> bool {
        let x = (point.x - self.feet.x) / self.scale;
        let y = (point.y - self.feet.y) / self.scale;
        [(16.0, 17.0), (35.0, 14.0), (54.0, 13.0)]
            .into_iter()
            .any(|(height, radius)| x * x + (y + height).powi(2) <= (radius + 4.0_f32).powi(2))
    }
}

#[derive(Default)]
pub struct Game {
    walked: f32,
    step: f32,
    width: f32,
    baseline: f32,
    recoil_time: f32,
    incoming: Vec<Flight>,
    pending: VecDeque<Point>,
    reply: Option<Reply>,
    splashes: Vec<(Point, f32, f32)>,
}

impl Game {
    pub fn advance(&mut self, dt: f32, width: f32, baseline: f32) {
        self.width = width;
        self.baseline = baseline;
        let dt = dt.clamp(0.0, 0.08);
        self.recoil_time = (self.recoil_time - dt).max(0.0);
        if self.reply.is_none() && self.recoil_time == 0.0 {
            let span = (width * 0.52).max(1.0);
            self.walked = (self.walked + dt * 48.0) % (span * 2.0);
            self.step = (self.step + dt * 7.7) % std::f32::consts::TAU;
        }
        let pose = self.pose();
        self.splashes.retain_mut(|(_, age, _)| {
            *age += dt;
            *age < SPLASH
        });
        self.incoming.retain_mut(|flight| {
            flight.age += dt;
            if flight.age < FLIGHT {
                return true;
            }
            self.splashes.push((flight.aim, 0.0, 1.0));
            if pose.contains(flight.aim) {
                self.recoil_time = 0.23;
                if self.pending.len() < 3 {
                    self.pending.push_back(flight.aim);
                }
            }
            false
        });
        if let Some(reply) = &mut self.reply {
            reply.age += dt;
            if reply.age >= WINDUP {
                reply.from.get_or_insert_with(|| pose.hand());
            }
            if reply.age >= WINDUP + RETURN_FLIGHT {
                self.splashes.push((reply.aim, 0.0, 2.3));
                self.reply = None;
            }
        } else if self.recoil_time == 0.0 {
            if let Some(hit) = self.pending.pop_front() {
                self.reply = Some(Reply {
                    aim: Point {
                        x: (hit.x + if hit.x < width * 0.5 { 64.0 } else { -64.0 })
                            .clamp(0.0, width),
                        y: (hit.y + 38.0).min(baseline),
                    },
                    from: None,
                    age: 0.0,
                });
            }
        }
    }

    pub fn pose(&self) -> Pose {
        let span = (self.width * 0.52).max(1.0);
        let progress = 1.0 - (self.walked / span - 1.0).abs();
        let depth = (progress * std::f32::consts::PI).sin();
        let x = self.width * 0.24 + span * progress;
        let direction = self.reply.as_ref().map_or_else(
            || if self.walked <= span { 1.0 } else { -1.0 },
            |reply| if reply.aim.x >= x { 1.0 } else { -1.0 },
        );
        Pose {
            feet: Point {
                x,
                y: self.baseline - depth * 65.0,
            },
            step: self.step.sin(),
            direction,
            recoil: (self.recoil_time / 0.23).sqrt(),
            scale: 1.0 - depth * 0.32,
            winding: self.reply.as_ref().map_or(0.0, |reply| {
                if reply.age <= WINDUP {
                    reply.age / WINDUP
                } else {
                    (1.0 - (reply.age - WINDUP) * 7.0).max(0.0)
                }
            }),
        }
    }

    pub fn throw_at(&mut self, aim: Point) {
        if self.incoming.len() >= MAX_THROWS {
            return;
        }
        self.incoming.push(Flight {
            aim,
            from: Point {
                x: self.width * 0.5 + (aim.x - self.width * 0.5) * 0.55,
                y: self.baseline + 23.0,
            },
            age: 0.0,
        });
    }

    pub fn balls(&self) -> impl Iterator<Item = (Point, f32)> + '_ {
        self.incoming
            .iter()
            .map(|flight| {
                let progress = flight.age / FLIGHT;
                (
                    flight.from.arc(flight.aim, progress, 39.0),
                    8.0 - progress * 4.0,
                )
            })
            .chain(self.reply.iter().filter_map(|reply| {
                let progress = (reply.age - WINDUP) / RETURN_FLIGHT;
                Some((
                    reply.from?.arc(reply.aim, progress, 37.0),
                    4.0 + progress * 12.0,
                ))
            }))
    }

    pub fn splashes(&self) -> impl Iterator<Item = (Point, f32, f32)> + '_ {
        self.splashes
            .iter()
            .map(|&(point, age, size)| (point, age / SPLASH, size))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn throws_into_empty_wallpaper_land_without_a_reply() {
        let mut game = Game::default();
        game.advance(0.0, 800.0, 500.0);
        game.throw_at(Point { x: 720.0, y: 180.0 });
        game.throw_at(Point { x: 710.0, y: 300.0 });
        assert_eq!(game.balls().count(), 2);
        for _ in 0..5 {
            game.advance(0.08, 800.0, 500.0);
        }
        assert_eq!(game.splashes().count(), 2);
        assert!(game.pending.is_empty() && game.reply.is_none());
    }

    #[test]
    fn a_hit_causes_recoil_then_a_return_throw() {
        let mut game = Game::default();
        game.advance(0.0, 800.0, 500.0);
        let feet = game.pose().feet;
        game.throw_at(Point {
            x: feet.x + 17.0,
            y: feet.y - 36.0,
        });
        assert!(game.pending.is_empty());
        for _ in 0..5 {
            game.advance(0.08, 800.0, 500.0);
        }
        assert!(game.pose().recoil > 0.0);
        for _ in 0..8 {
            game.advance(0.08, 800.0, 500.0);
        }
        assert_eq!(game.balls().count(), 1);
        for _ in 0..12 {
            game.advance(0.08, 800.0, 500.0);
        }
        assert!(game.reply.is_none());
    }

    #[test]
    fn aiming_at_the_edge_can_miss_if_the_snowman_walks_away() {
        let mut game = Game::default();
        game.advance(0.0, 800.0, 500.0);
        let feet = game.pose().feet;
        let aim = Point {
            x: feet.x - 12.0,
            y: feet.y - 36.0,
        };
        assert!(game.pose().contains(aim));
        game.throw_at(aim);
        for _ in 0..5 {
            game.advance(0.08, 800.0, 500.0);
        }
        assert_eq!(game.splashes().count(), 1);
        assert_eq!(game.pose().recoil, 0.0);
        assert!(game.pending.is_empty() && game.reply.is_none());
    }
}
