// One indirect draw for the populated, visible segments of the field.
// Conservatively include the entire scatter radius at both endpoints.
struct Node {p:vec4f, col:vec4f};
struct Draw {vertices:atomic<u32>, instances:u32, first:u32, start:u32};
@group(0) @binding(1) var<storage, read> nodes:array<Node>;
@group(0) @binding(2) var<storage, read_write> segments:array<u32>;
@group(0) @binding(3) var<storage, read_write> command:Draw;
var<workgroup> alive:atomic<u32>;
var<workgroup> startIndex:u32;
@compute @workgroup_size(128)
fn compact(@builtin(global_invocation_id) id:vec3u,@builtin(local_invocation_index) lane:u32) {
  let k=id.x;
  let a=nodes[k];
  let b=nodes[min(k+1u,arrayLength(&nodes)-1u)];
  let r=max(a.p.w,b.p.w)*6.5+.005;
  let lo=min(a.p.xyz,b.p.xyz)-r;
  let hi=max(a.p.xyz,b.p.xyz)+r;
  let halfExtent=max(hi.z,.001)*vec2f(u.eye.z,1.)/u.eye.y;
  let visible=(k%384u!=383u && hi.z>.55 && lo.z<72. && max(a.col.w,b.col.w)>.0005 &&
    all(lo.xy<halfExtent) && all(hi.xy> -halfExtent));
  var j=0u;
  if (visible){ j=atomicAdd(&alive,1u); }
  workgroupBarrier();
  if(lane==0u){
    let copies=u32(ceil(u.load.x/196096.));
    startIndex=atomicAdd(&command.vertices,atomicLoad(&alive)*copies)/copies;
    if(k==0u){command.instances=1u;}
  }
  workgroupBarrier();
  if(visible){segments[startIndex+j]=k;}
}
