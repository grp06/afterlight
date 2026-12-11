// Four indirect lists. Keep particle identities stable as a segment approaches
// the camera, fading the fractional last layer instead of popping in a cloud.
struct Node {p:vec4f, col:vec4f};
struct Draw {vertices:atomic<u32>, instances:u32, first:u32, start:u32};
@group(0) @binding(1) var<storage, read> nodes:array<Node>;
@group(0) @binding(2) var<storage, read_write> segments:array<u32>;
@group(0) @binding(3) var<storage, read_write> command:array<Draw,4>;
var<workgroup> alive:array<atomic<u32>,4>;
var<workgroup> startIndex:array<u32,4>;
@compute @workgroup_size(128)
fn compact(@builtin(global_invocation_id) id:vec3u,@builtin(local_invocation_index) lane:u32) {
  let k=id.x;
  let a=nodes[k];
  let b=nodes[min(k+1u,arrayLength(&nodes)-1u)];
  let r=max(a.p.w,b.p.w)*6.5+.005;
  let lo=min(a.p.xyz,b.p.xyz)-r;
  let hi=max(a.p.xyz,b.p.xyz)+r;
  let halfExtent=max(hi.z,.001)*vec2f(u.eye.z,1.)/u.eye.y;
  let power=max(a.col.w,b.col.w);
  let visible=(k%384u!=383u && hi.z>.55 && lo.z<72. && power>.0005 &&
    all(lo.xy<halfExtent) && all(hi.xy> -halfExtent));
  var j=0u;
  var bin=0u;
  var packed=0u;
  if (visible){
    let depth=max(.55,lo.z);
    let pixels=r*u.eye.y*u.budget.x*.5/depth;
    let near=1.-smoothstep(13.,38.,depth);
    let bright=smoothstep(.13,.95,power);
    let coverage=smoothstep(3.,26.,pixels);
    let accent=sat(u.rhythm.y*.55+u.section.y+u.voices.z*.3);
    let weight=max(near,sat(.13+.42*coverage+.35*bright+.14*accent));
    let full=u.load.x/196096.;
    let layers=min(full,max(2.,full*mix(weight,1.,u.budget.y)));
    // 18 bits for the segment, 14 for a fixed-point layer count (up to 63.996).
    let fixed=u32(round(layers*256.));
    bin=min(3u,u32(max(0.,ceil((f32(fixed)/256.)*4./full)-1.)));
    packed=k|(fixed<<18u);
    j=atomicAdd(&alive[bin],1u);
  }
  workgroupBarrier();
  if(lane<4u){
    let copies=u32(ceil(u.load.x*f32(lane+1u)/(4.*196096.)));
    let count=atomicLoad(&alive[lane]);
    if(count>0u){startIndex[lane]=atomicAdd(&command[lane].vertices,count*copies)/copies;}
    // 10M budget times quantization stays below 2^24 indices per list.
    if(id.x<4u){command[lane].instances=1u;command[lane].first=lane<<24u;}
  }
  workgroupBarrier();
  if(visible){segments[bin*196608u+startIndex[bin]+j]=packed;}
}
