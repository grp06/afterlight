// XZ terrain. Both the visible mesh and the solver address the same samples.
fn riverRock(xz:vec2f, seed:f32)->f32 {
  let bend=xz.x-.19*sin(xz.y*5.+seed*6.);
  let vein=.045*sin(11.*xz.y+12.*xz.x+seed*21.);
  return -.43+.18*smoothstep(.12,.78,abs(bend))+.055*cos(bend*13.+vein*8.)+vein;
}
fn bedCoord(p:vec2f)->vec2u{return vec2u(clamp(round((p+.999999)*31.5),vec2f(0.),vec2f(63.)));}
fn bedId(ij:vec2u)->u32{return ij.x+64u*ij.y;}
fn bedXZ(ij:vec2u)->vec2f{return vec2f(ij)*(2./63.)-1.;}
