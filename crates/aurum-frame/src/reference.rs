//! CPU version of the motion search and middle-frame passes in
//! `win/shaders/framegen.hlsl`, step for step, on grey images. It lets the
//! method be tested without a GPU: a moving object must land halfway, and the
//! result must beat simply blending the two frames.
#[derive(Debug, Clone)]
pub struct Img {
    pub w: usize,
    pub h: usize,
    pub px: Vec<f32>,
}

impl Img {
    pub fn new(w: usize, h: usize) -> Self {
        Img { w, h, px: vec![0.0; w * h] }
    }

    pub fn at(&self, x: usize, y: usize) -> f32 {
        self.px[y * self.w + x]
    }

    pub fn set(&mut self, x: usize, y: usize, v: f32) {
        self.px[y * self.w + x] = v;
    }

    /// Bilinear sample at pixel coordinates (centres at +0.5), clamped at the edges,
    /// like `SampleLevel` with a linear clamp sampler.
    pub fn sample(&self, x: f32, y: f32) -> f32 {
        let fx = (x - 0.5).clamp(0.0, (self.w - 1) as f32);
        let fy = (y - 0.5).clamp(0.0, (self.h - 1) as f32);
        let (x0, y0) = (fx.floor() as usize, fy.floor() as usize);
        let (x1, y1) = ((x0 + 1).min(self.w - 1), (y0 + 1).min(self.h - 1));
        let (tx, ty) = (fx - x0 as f32, fy - y0 as f32);
        let a = self.at(x0, y0) * (1.0 - tx) + self.at(x1, y0) * tx;
        let b = self.at(x0, y1) * (1.0 - tx) + self.at(x1, y1) * tx;
        a * (1.0 - ty) + b * ty
    }

    /// `CSLuma` / `CSDown`: half size, sampling at the centre of each 2×2 block.
    pub fn half(&self) -> Img {
        let (w, h) = (self.w.div_ceil(2).max(1), self.h.div_ceil(2).max(1));
        let mut o = Img::new(w, h);
        for y in 0..h {
            for x in 0..w {
                o.set(x, y, self.sample(x as f32 * 2.0 + 1.0, y as f32 * 2.0 + 1.0));
            }
        }
        o
    }

    pub fn mean_abs_diff(&self, other: &Img) -> f32 {
        self.px.iter().zip(&other.px).map(|(a, b)| (a - b).abs()).sum::<f32>() / self.px.len() as f32
    }
}

pub type Flow = Vec<Vec<(f32, f32)>>;

fn block_cost(prev: &Img, curr: &Img, cx: f32, cy: f32, v: (f32, f32), block: usize) -> f32 {
    let half = block as f32 * 0.5;
    let mut sad = 0.0;
    for y in 0..block {
        for x in 0..block {
            let px = cx + x as f32 - half + 0.5;
            let py = cy + y as f32 - half + 0.5;
            let a = prev.sample(px - v.0 * 0.5, py - v.1 * 0.5);
            let b = curr.sample(px + v.0 * 0.5, py + v.1 * 0.5);
            sad += (a - b).abs();
        }
    }
    sad / (block * block) as f32
}

/// `CSFlow`: symmetric block matching around the coarse level's guess.
pub fn search(prev: &Img, curr: &Img, coarse: Option<&Flow>, block: usize, radius: i32) -> Flow {
    let (bw, bh) = (prev.w.div_ceil(block), prev.h.div_ceil(block));
    let mut out = vec![vec![(0.0, 0.0); bw]; bh];
    for (by, row) in out.iter_mut().enumerate() {
        for (bx, cell) in row.iter_mut().enumerate() {
            let (cx, cy) = ((bx as f32 + 0.5) * block as f32, (by as f32 + 0.5) * block as f32);
            let pred = coarse.map_or((0.0, 0.0), |c| {
                let (cy_i, cx_i) = ((by / 2).min((bh - 1) / 2).min(c.len() - 1), (bx / 2).min((bw - 1) / 2).min(c[0].len() - 1));
                let v = c[cy_i][cx_i];
                (v.0 * 2.0, v.1 * 2.0)
            });
            let mut best = (0.0, 0.0);
            let mut best_cost = block_cost(prev, curr, cx, cy, (0.0, 0.0), block) + 0.002;
            // around the coarse guess, and around no motion in case the coarse
            // level missed a small object
            for centre in [pred, (0.0, 0.0)] {
                for dy in -radius..=radius {
                    for dx in -radius..=radius {
                        let v = (centre.0 + dx as f32, centre.1 + dy as f32);
                        let c = block_cost(prev, curr, cx, cy, v, block) + 0.0005 * ((dx * dx + dy * dy) as f32).sqrt();
                        if c < best_cost {
                            best_cost = c;
                            best = v;
                        }
                    }
                }
                if coarse.is_none() {
                    break;
                }
            }
            *cell = best;
        }
    }
    out
}

/// `CSSmooth`: each block may take a neighbour's vector if that vector matches
/// this block better. Lone wrong vectors are replaced, but a small object
/// moving on its own keeps its vector (a plain median would erase it).
pub fn smooth(prev: &Img, curr: &Img, f: &Flow, block: usize) -> Flow {
    let (h, w) = (f.len() as i32, f[0].len() as i32);
    let mut out = f.clone();
    for y in 0..h {
        for x in 0..w {
            let (cx, cy) = ((x as f32 + 0.5) * block as f32, (y as f32 + 0.5) * block as f32);
            let own = f[y as usize][x as usize];
            let mut best = own;
            let mut best_cost = block_cost(prev, curr, cx, cy, own, block);
            for dy in -1..=1 {
                for dx in -1..=1 {
                    let v = f[(y + dy).clamp(0, h - 1) as usize][(x + dx).clamp(0, w - 1) as usize];
                    // a neighbour must be clearly better, so ties keep the block's own vector
                    let c = block_cost(prev, curr, cx, cy, v, block) + 0.001;
                    if c < best_cost {
                        best_cost = c;
                        best = v;
                    }
                }
            }
            out[y as usize][x as usize] = best;
        }
    }
    out
}

/// Bilinear read of a vector grid at normalised coordinates, like sampling the flow texture.
fn flow_at(f: &Flow, u: f32, v: f32) -> (f32, f32) {
    let (h, w) = (f.len(), f[0].len());
    let fx = (u * w as f32 - 0.5).clamp(0.0, (w - 1) as f32);
    let fy = (v * h as f32 - 0.5).clamp(0.0, (h - 1) as f32);
    let (x0, y0) = (fx.floor() as usize, fy.floor() as usize);
    let (x1, y1) = ((x0 + 1).min(w - 1), (y0 + 1).min(h - 1));
    let (tx, ty) = (fx - x0 as f32, fy - y0 as f32);
    let l = |a: (f32, f32), b: (f32, f32), t: f32| (a.0 + (b.0 - a.0) * t, a.1 + (b.1 - a.1) * t);
    l(l(f[y0][x0], f[y0][x1], tx), l(f[y1][x0], f[y1][x1], tx), ty)
}

/// `CSSynth` with phase 0.5: the frame halfway between `prev` and `curr`.
/// `flow` is at half size, so its vectors are doubled.
pub fn middle(prev: &Img, curr: &Img, flow: &Flow) -> Img {
    let mut out = Img::new(curr.w, curr.h);
    let (fw, fh) = (flow[0].len() as f32, flow.len() as f32);
    for y in 0..curr.h {
        for x in 0..curr.w {
            let (px, py) = (x as f32 + 0.5, y as f32 + 0.5);
            let (u, v) = (px / curr.w as f32, py / curr.h as f32);
            let s = |du: f32, dv: f32| {
                let f = flow_at(flow, u + du, v + dv);
                (f.0 * 2.0, f.1 * 2.0)
            };
            let cands = [s(0.0, 0.0), (0.0, 0.0), s(1.0 / fw, 0.0), s(-1.0 / fw, 0.0), s(0.0, 1.0 / fh), s(0.0, -1.0 / fh)];
            let (mut ba, mut bb, mut be) = (0.0, 0.0, f32::MAX);
            for (i, c) in cands.iter().enumerate() {
                let a = prev.sample(px - c.0 * 0.5, py - c.1 * 0.5);
                let b = curr.sample(px + c.0 * 0.5, py + c.1 * 0.5);
                let e = (a - b).abs() + if i == 0 { 0.0 } else { 0.01 };
                if e < be {
                    (ba, bb, be) = (a, b, e);
                }
            }
            let w = 0.5 + 0.5 * ((be - 0.08) / 0.12).clamp(0.0, 1.0);
            out.set(x, y, ba + (bb - ba) * w);
        }
    }
    out
}

/// The whole chain as the GPU runs it: three-level pyramid, coarse to fine, smoothed.
pub fn interpolate(prev: &Img, curr: &Img, block: usize) -> Img {
    let pp = [prev.half(), prev.half().half(), prev.half().half().half()];
    let cp = [curr.half(), curr.half().half(), curr.half().half().half()];
    let mut coarse: Option<Flow> = None;
    for i in (0..3).rev() {
        let raw = search(&pp[i], &cp[i], coarse.as_ref(), block, if i == 2 { 6 } else { 2 });
        coarse = Some(smooth(&pp[i], &cp[i], &raw, block));
    }
    middle(prev, curr, coarse.as_ref().unwrap())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Smooth value noise in 0..1, the same for any position: stands in for game textures.
    fn noise(x: f32, y: f32, seed: u32) -> f32 {
        let h = |ix: i32, iy: i32| {
            let mut n = (ix as u32).wrapping_mul(374761393) ^ (iy as u32).wrapping_mul(668265263) ^ seed.wrapping_mul(2246822519);
            n = (n ^ (n >> 13)).wrapping_mul(1274126177);
            (n ^ (n >> 16)) as f32 / u32::MAX as f32
        };
        let (fx, fy) = (x.floor(), y.floor());
        let (tx, ty) = (x - fx, y - fy);
        let (tx, ty) = (tx * tx * (3.0 - 2.0 * tx), ty * ty * (3.0 - 2.0 * ty));
        let (ix, iy) = (fx as i32, fy as i32);
        let a = h(ix, iy) + (h(ix + 1, iy) - h(ix, iy)) * tx;
        let b = h(ix, iy + 1) + (h(ix + 1, iy + 1) - h(ix, iy + 1)) * tx;
        a + (b - a) * ty
    }

    /// Textured background, scrolled by `pan`, with a 64 px textured square at (sx, sy).
    fn scene_pan(w: usize, h: usize, sx: f32, sy: f32, pan: f32) -> Img {
        let mut img = Img::new(w, h);
        for y in 0..h {
            for x in 0..w {
                let (fx, fy) = (x as f32 + 0.5, y as f32 + 0.5);
                let bg = 0.2 + 0.4 * noise((fx - pan) / 9.0, fy / 9.0, 1);
                let (dx, dy) = (fx - sx, fy - sy);
                let inside = (0.0..64.0).contains(&dx) && (0.0..64.0).contains(&dy);
                img.set(x, y, if inside { 0.5 + 0.5 * noise(dx / 6.0, dy / 6.0, 2) } else { bg });
            }
        }
        img
    }

    fn scene(w: usize, h: usize, sx: f32, sy: f32) -> Img {
        scene_pan(w, h, sx, sy, 0.0)
    }

    fn naive_blend(a: &Img, b: &Img) -> Img {
        Img { w: a.w, h: a.h, px: a.px.iter().zip(&b.px).map(|(x, y)| (x + y) * 0.5).collect() }
    }

    #[test]
    fn sampling_matches_pixels_at_centres() {
        let img = scene(32, 32, 5.0, 5.0);
        assert!(noise(3.0, 4.0, 1) == noise(3.0, 4.0, 1));
        assert!((img.sample(10.5, 7.5) - img.at(10, 7)).abs() < 1e-6);
    }

    #[test]
    fn moving_square_lands_halfway() {
        // a quarter of 1080p; the square moves 24 × 12 px between frames
        let (w, h) = (480, 270);
        let prev = scene(w, h, 150.0, 90.0);
        let curr = scene(w, h, 174.0, 102.0);
        let truth = scene(w, h, 162.0, 96.0);
        let ours = interpolate(&prev, &curr, 4);
        let ours_err = ours.mean_abs_diff(&truth);
        let blend_err = naive_blend(&prev, &curr).mean_abs_diff(&truth);
        eprintln!("moving square: ours {ours_err:.4}, plain blend {blend_err:.4}");
        assert!(ours_err < blend_err * 0.35, "ours {ours_err:.4} vs blend {blend_err:.4}");
    }

    #[test]
    fn fast_pan_is_followed() {
        // camera turns: the whole background moves 40 px, the square 20 px the other way
        let (w, h) = (480, 270);
        let prev = scene_pan(w, h, 200.0, 100.0, 0.0);
        let curr = scene_pan(w, h, 180.0, 100.0, 40.0);
        let truth = scene_pan(w, h, 190.0, 100.0, 20.0);
        let ours = interpolate(&prev, &curr, 4).mean_abs_diff(&truth);
        let blend = naive_blend(&prev, &curr).mean_abs_diff(&truth);
        eprintln!("pan: ours {ours:.4}, plain blend {blend:.4}");
        assert!(ours < blend * 0.4, "ours {ours:.4} vs blend {blend:.4}");
    }

    #[test]
    fn small_object_keeps_its_motion() {
        // 64 px square moving alone: smoothing must not erase its vector
        let (w, h) = (480, 270);
        let prev = scene(w, h, 300.0, 150.0);
        let curr = scene(w, h, 316.0, 150.0);
        let truth = scene(w, h, 308.0, 150.0);
        let ours = interpolate(&prev, &curr, 4).mean_abs_diff(&truth);
        let blend = naive_blend(&prev, &curr).mean_abs_diff(&truth);
        eprintln!("small move: ours {ours:.4}, plain blend {blend:.4}");
        assert!(ours < blend * 0.35, "ours {ours:.4} vs blend {blend:.4}");
    }

    #[test]
    fn still_picture_is_unchanged() {
        let a = scene(160, 96, 30.0, 20.0);
        let out = interpolate(&a, &a, 4);
        assert!(out.mean_abs_diff(&a) < 1e-4);
    }
}
