// xyz is the outward unit normal of the nearest plane. w is a signed
// distance bound. The faceted caps and sides use the same six planes in
// the fluid solver and the ray marcher, independent of camera orientation.
fn splashSpire(p:vec3f, origin:vec2f, tip:f32, size:f32)->vec4f {
  let q=p.xz-origin;
  let side=dot(abs(q),vec2f(.8660254,.5));
  let n=select(vec2f(0.,1.),vec2f(.8660254,.5),side>abs(q.y))
        * select(vec2f(-1.),vec2f(1.),q>=vec2f(0.));
  let d=max(side,abs(q.y));
  let cap=vec2f(p.y-tip,-.74-p.y);
  let cut=(d+.625*max(cap.x,cap.y))*.8479983;
  let wall=d-size;
  let ny=select(-.625,.625,cap.x>cap.y);
  return select(vec4f(n.x,0.,n.y,wall),vec4f(vec3f(n.x,ny,n.y)*.8479983,cut),cut>wall);
}
fn barrierFrame(p:vec3f,seed:f32,kind:f32,scar:f32)->vec4f {
  let shift=seed-.5;
  let rear=select(-1.,1.,kind>1.5);
  let a=splashSpire(p,vec2f(-.43+.12*shift,-.14*rear),.44+.32*shift-.26*scar,.103);
  let b=splashSpire(p,vec2f(.18*shift,.22*rear),.66-.22*seed-.42*scar,.122-.026*scar);
  let c=splashSpire(p,vec2f(.40+.13*shift,-.16*rear+.13*shift),.31+.24*seed-.12*scar,.083+.013*kind);
  let ab=select(a,b,b.w<a.w);
  return select(ab,c,c.w<ab.w);
}
fn barrier(p:vec3f,seed:f32,kind:f32,scar:f32)->f32 {
  return barrierFrame(p,seed,kind,scar).w;
}
