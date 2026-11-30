const path = require('path');
const Geo = require('../geo.js');
global.window = {}; require('../decl.js'); const DECL = window.DECL;
const out = {};
out.utm = [[-41.4717,-72.9367],[-41.1005,-72.4935],[-43.2,-71.8],[-41.32,-72.61]].map(([la,lo])=>({la,lo,auto:Geo.toUTM(la,lo),z18:Geo.toUTM(la,lo,18)}));
const p = Geo.destination(-41.47,-72.94,47,5700);
out.roundtrip = {p, d:Geo.distance(-41.47,-72.94,p[0],p[1]), b:Geo.bearing(-41.47,-72.94,p[0],p[1])};
const ang = (a,b,g)=>Geo.vecToAngles(Geo.camFromEuler(a,b,g));
out.euler = {north_level:ang(0,90,0), west:ang(90,90,0), down10:ang(0,80,0), flat:ang(0,0,0)};
// quaternion from W3C ZXY euler
function q(a,b,g){const D=Math.PI/180;const [x1,y1,z1]=[b*D/2,g*D/2,a*D/2];
 const cX=Math.cos(x1),cY=Math.cos(y1),cZ=Math.cos(z1),sX=Math.sin(x1),sY=Math.sin(y1),sZ=Math.sin(z1);
 return [sX*cY*cZ-cX*sY*sZ, cX*sY*cZ+sX*cY*sZ, cX*cY*sZ+sX*sY*cZ, cX*cY*cZ-sX*sY*sZ];}
let maxErr=0; for(let i=0;i<2000;i++){const a=Math.random()*360,b=Math.random()*360-180,g=Math.random()*180-90;
 const v1=Geo.camFromEuler(a,b,g),v2=Geo.camFromQuat(q(a,b,g)); maxErr=Math.max(maxErr,Math.hypot(v1[0]-v2[0],v1[1]-v2[1],v1[2]-v2[2]));}
out.quatMaxErr=maxErr;
// flat terrain intersection
const pts=Geo.profilePoints(-41.47,-72.94,47,30000,10); const H=pts.map(()=>0);
out.flat={hit:Geo.intersectProfile(pts,H,200,-2,0.13,80), naive:200/Math.tan(2*Math.PI/180)};
out.flat15={hit:Geo.intersectProfile(pts,H,200,-1.5,0.13,80)?.d, hit25:Geo.intersectProfile(pts,H,200,-2.5,0.13,80)?.d};
// ridge then valley: ridge 150m at 2-2.2km
const H2=pts.map(o=>o.d>2000&&o.d<2200?150:0);
out.ridge=Geo.intersectProfile(pts,H2,200,-1.5,0.13,80);
// cross bearings
const T=[-41.40,-72.80], A={lat:-41.47,lon:-72.94}, B={lat:-41.30,lon:-72.95};
A.az=Geo.bearing(A.lat,A.lon,T[0],T[1]); B.az=Geo.bearing(B.lat,B.lon,T[0],T[1]);
const c=Geo.crossBearings(A,B); out.cross={c, errM:Geo.distance(c.lat,c.lon,T[0],T[1])};
out.decl=[[-41.47,-72.94],[-33.45,-70.67],[-53.16,-70.92],[-42.48,-73.76]].map(([la,lo])=>[la,lo,+Geo.declination(DECL,la,lo,2026.91).toFixed(2)]);
out.expEl=Geo.expectedElevation(100,2652,30000,0.13);
console.log(JSON.stringify(out,null,1));
