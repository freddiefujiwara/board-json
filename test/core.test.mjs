import test from 'node:test';
import assert from 'node:assert/strict';
import {boardDimensions, fitViewport, validateBoard, validateImageSource, parseBoard, prepareBoard, renderBoard, wrapText, SUPPORTED_SCHEMAS, SHAPE_TYPES, MIN_POLYGON_POINTS, MAX_POLYGON_POINTS, normalizeAnimation, evaluateAnimation, staticAnimationState, animationImageSources, assertAnimationImageBudget, applyAnimationTransform, MAX_ANIMATION_IMAGE_TOTAL_LENGTH, MAX_ANIMATION_IMAGE_KEYFRAMES} from '../src/index.mjs';
import {normalizeObjectBase} from '../src/validation.mjs';
import {decodeDataImage, drawObject} from '../src/renderer.mjs';

const rect={id:'r',type:'rect',x:0,y:0,w:400,h:200};
const line={id:'l',type:'line',x:0,y:1,w:50,h:25,color:'#00FF00'};
const text={id:'t',type:'text',x:5,y:5,w:40,h:12,text:'こんにちは\nWorld'};
const imgSource='data:image/png;base64,abcd';
const img={id:'i',type:'image',x:1,y:2,w:20,h:30,src:imgSource};
const board=(objects=[rect,line,text,img],extra={})=>({schema:1,demo:true,objects,...extra});

test('dimensions: v1 defaults to landscape and preserves the authored orientation',()=>{
  assert.deepEqual(boardDimensions(),{width:1200,height:675});
  assert.deepEqual(boardDimensions({orientation:'landscape'}),{width:1200,height:675});
  assert.deepEqual(boardDimensions({orientation:'portrait'}),{width:675,height:1200});
  for(const orientation of ['invalid',null,1])assert.throws(()=>boardDimensions({orientation}),/orientation/);
  assert.deepEqual(fitViewport(1200,675,boardDimensions()),{scale:1,left:0,top:0});
  assert.deepEqual(fitViewport(1000,1000,boardDimensions()),{scale:5/6,left:0,top:218.75});
  assert.deepEqual(fitViewport(1200,675,boardDimensions({orientation:'portrait'})),{scale:0.5625,left:410.15625,top:0});
  for(const width of [0,-1,NaN,Infinity,'1000'])assert.throws(()=>fitViewport(width,1,boardDimensions()),/positive finite/);
  assert.throws(()=>fitViewport(200,0,boardDimensions()),/positive finite/);
  assert.throws(()=>fitViewport(200,200,{width:0,height:1}),/positive finite/);
});

test('v1 canonical ordering, defaults and existing board field compatibility',()=>{
  const data=board();const normalized=validateBoard(data);
  assert.deepEqual(normalized.objects[0],{...rect,color:'#214267',text:''});
  assert.deepEqual(Object.keys(normalized.objects[3]),['id','type','x','y','w','h','color','text','src']);
  assert.equal(data.objects[0].color,undefined);
  assert.equal(normalized.objects[1].color,'#00FF00');
  assert.equal(normalized.objects[2].text,'こんにちは\nWorld');
  assert.deepEqual(parseBoard(JSON.stringify(data)),normalized);
  assert.equal(validateBoard(board([],{orientation:'portrait'})).orientation,'portrait');
  assert.equal(validateBoard(board(Array.from({length:50},(_,i)=>({...rect,id:`r_${i}`})))).objects.length,50);
  assert.equal(normalizeObjectBase({...rect,type:'ellipse'},['ellipse']).type,'ellipse');
  assert.deepEqual(validateBoard(board([{...rect,x:1800,y:1800,w:1800,h:1800,color:'#abcdef',text:'a'.repeat(200)}])).objects[0].x,1800);
  assert.equal(validateBoard(board([{...rect,src:'ignored'}])).objects[0].src,undefined);
});

test('invalid roots, schemas, duplicate IDs and object field bounds are rejected',()=>{
  for(const bad of [null,[],0,'',{},board([],{demo:false}),board([],{objects:{}}),board(new Array(51))])assert.throws(()=>validateBoard(bad),/Invalid Board JSON/);
  for(const schema of [0,3,'1','2',1.5,null,undefined])assert.throws(()=>validateBoard(board([],{schema})),/Unsupported/);
  assert.throws(()=>parseBoard(42),/string/);
  assert.throws(()=>parseBoard('{'),SyntaxError);
  assert.throws(()=>validateBoard(board([rect,{...rect}])),/Duplicate/);
  for(const bad of [null,[],false,'bad',,])assert.throws(()=>validateBoard(board([bad])),/Invalid board object/);
  assert.throws(()=>validateBoard(board(new Array(1))),/Invalid board object/);
  for(const bad of [{...rect,id:1},{...rect,id:'a a'},{...rect,id:'a'.repeat(41)},{...rect,type:'ellipse'}])assert.throws(()=>validateBoard(board([bad])),/id or type/);
  for(const bad of [{...rect,x:-1},{...rect,x:Infinity},{...rect,x:'0'},{...rect,y:1801},{...rect,w:0},{...rect,h:0}])assert.throws(()=>validateBoard(board([bad])),/position or size/);
  for(const bad of [{...rect,color:1},{...rect,color:'red'},{...rect,text:1},{...rect,text:'a'.repeat(201)}])assert.throws(()=>validateBoard(board([bad])),/color or text/);
});

test('image allowlist and length limits match v1',()=>{
  for(const type of ['png','jpeg','webp'])assert.equal(validateImageSource(`data:image/${type};base64,abcd`),`data:image/${type};base64,abcd`);
  const prefix='data:image/png;base64,';
  // A padded Base64 payload must occupy complete four-character groups.
  const largest=prefix+'a'.repeat(Math.floor((120000-prefix.length)/4)*4);
  assert.equal(validateImageSource(largest),largest);
  assert.throws(()=>validateImageSource(largest+'aaaa'),/Invalid embedded image/);
  for(const valid of ['YWJj','YWI=','YQ==','YWJjYQ=='])assert.equal(validateImageSource(prefix+valid),prefix+valid);
  for(const invalid of ['a','ab','abc','abcd=','a===','ab=c','a=bc','abcd====','abcd\n','abcd\r','abcd ']){
    const src=prefix+invalid;
    assert.throws(()=>validateImageSource(src),/Invalid embedded image/);
    assert.throws(()=>validateBoard(board([{...img,src}])),/Invalid embedded image/);
    assert.throws(()=>parseBoard(JSON.stringify(board([{...img,src}]))),/Invalid embedded image/);
  }
  for(const src of [null,'https://example.com/p.png','data:image/svg+xml;base64,aaaa',prefix])assert.throws(()=>validateImageSource(src),/Invalid embedded image/);
  assert.throws(()=>validateBoard(board([{...img,src:'no'}])),/Invalid embedded image/);
});

test('prepareBoard validates, decodes unique images, awaits failure without painting',async()=>{
  const loaded=[];
  const prepared=await prepareBoard(board([img,{...img,id:'i2'},rect]),{loadImage:async src=>{loaded.push(src);return {src};}});
  assert.deepEqual(loaded,[imgSource]);assert.deepEqual(prepared.images.get(imgSource),{src:imgSource});
  assert.deepEqual(prepared.dimensions,boardDimensions());
  await assert.rejects(prepareBoard(board([img]),{loadImage:async()=>{throw new Error('Decode failed');}}),/Decode failed/);
  await assert.rejects(prepareBoard(null),/Invalid Board/);
  const original=globalThis.Image;
  try {
    globalThis.Image=class{async decode(){this.decoded=true;}};
    const result=await decodeDataImage(imgSource);assert.equal(result.src,imgSource);assert.equal(result.decoded,true);
    const p=await prepareBoard(board([img]));assert.equal(p.images.get(imgSource).decoded,true);
  } finally {globalThis.Image=original;}
});

test('plain text wrapping preserves empty, linebreaks, unicode and punctuation',()=>{
  const measure=s=>Array.from(s).length;
  assert.deepEqual(wrapText('',4,measure),['']);
  assert.deepEqual(wrapText('ab\n\ncd',4,measure),['ab','','cd']);
  for(const separator of ['\n','\r\n','\r','\u2028','\u2029']){
    assert.deepEqual(wrapText('ab'+separator+separator+'cd'+separator,4,measure),['ab','','cd','']);
  }
  assert.deepEqual(wrapText('a\r\nb\rc\nd\u2028e\u2029f',4,measure),['a','b','c','d','e','f']);
  assert.deepEqual(wrapText('abcde',2,measure),['ab','cd','e']);
  assert.deepEqual(wrapText('始。終',2,measure),['始。','終']);
  assert.deepEqual(wrapText('😀😀',1,measure),['😀','😀']);
});

function fixture({initialWidth=1,initialHeight=1,noContext=false,ascent}={}){
  const calls=[];const ctx=new Proxy({}, {get:(o,k)=> k==='measureText'?value=>({width:Array.from(value).length*8,actualBoundingBoxAscent:ascent}): (...args)=>calls.push([k,...args]),set:(o,k,v)=>{calls.push([k,v]);return true;}});
  const canvas={width:initialWidth,height:initialHeight,clientWidth:960,clientHeight:540,getContext:type=>{assert.equal(type,'2d');return noContext?null:ctx;}};
  return {calls,ctx,canvas};
}

test('renderBoard fills full backing store, aspect-fits, clips and renders ordered primitives',async()=>{
  const p=await prepareBoard(board(),{loadImage:async()=>({decoded:true})});const {canvas,calls}=fixture();
  assert.deepEqual(renderBoard(canvas,p,{width:1000,height:1000,pixelRatio:2}),{scale:5/6,left:0,top:218.75});
  assert.equal(canvas.width,2000);assert.equal(canvas.height,2000);
  assert.deepEqual(calls.find(c=>c[0]==='fillRect'),['fillRect',0,0,2000,2000]);
  assert(calls.some(c=>c[0]==='roundRect'&&c[5]===14));
  assert(calls.some(c=>c[0]==='lineTo'&&c[1]===50&&c[2]===26));
  assert(calls.some(c=>c[0]==='fillText'));
  assert(calls.some(c=>c[0]==='drawImage'&&c[1].decoded));
  assert.equal(calls.filter(c=>c[0]==='save').length,calls.filter(c=>c[0]==='restore').length);
  // Existing size is preserved, options and Canvas dimensions default to caller CSS dimensions.
  const f=fixture({initialWidth:960,initialHeight:540});renderBoard(f.canvas,p);assert.equal(f.canvas.width,960);
  renderBoard(canvas,p,{width:1000,height:1000,pixelRatio:2,style:{rectRadius:0,fontWeight:400,background:'#112233'}});
  assert(calls.some(c=>c[0]==='roundRect'&&c[5]===0));
  assert(calls.some(c=>c[0]==='fillStyle'&&c[1]==='#112233'));
});

test('text clipping and invalid canvas options',async()=>{
  const p=await prepareBoard(board([{...text,x:1200,y:0},{...text,id:'bottom',x:0,y:675},{...text,id:'tiny',x:0,y:674,h:30}]));
  const f=fixture();renderBoard(f.canvas,p,{width:100,height:100,pixelRatio:1});assert(!f.calls.some(c=>c[0]==='fillText'));
  for(const ratio of [0,NaN,Infinity,9])assert.throws(()=>renderBoard(f.canvas,p,{pixelRatio:ratio}),/pixel ratio/);
  for(const [width,height] of [[0.1,200],[200,0.1],[9000,9000],[17000,10],[10,17000]])assert.throws(()=>renderBoard(f.canvas,p,{width,height,pixelRatio:1}),/Canvas dimensions/);
  assert.throws(()=>renderBoard(fixture({noContext:true}).canvas,p),/context unavailable/);
  assert.throws(()=>drawObject(f.ctx,{...rect,type:'bad'},boardDimensions(),new Map()),/Unsupported board object/);
  const small=await prepareBoard(board([{...rect,w:2,h:4}]));renderBoard(f.canvas,small);assert(f.calls.some(c=>c[0]==='roundRect'&&c[5]===1));
});

test('text ink above the top baseline shifts down instead of clipping',async()=>{
  const p=await prepareBoard(board([text]));
  // Positive actualBoundingBoxAscent (taller fallback glyphs, e.g. Japanese):
  // every line moves down by the overflow, keeping the line spacing.
  const shifted=fixture({ascent:3});renderBoard(shifted.canvas,p,{width:1200,height:675,pixelRatio:1});
  assert.deepEqual(shifted.calls.filter(c=>c[0]==='fillText').map(c=>c[3]),[8,22.4]);
  // Negative ascent (ink already below y, e.g. English) keeps the old position.
  const unshifted=fixture({ascent:-2});renderBoard(unshifted.canvas,p,{width:1200,height:675,pixelRatio:1});
  assert.deepEqual(unshifted.calls.filter(c=>c[0]==='fillText').map(c=>c[3]),[5,19.4]);
});

const ellipse={id:'e',type:'ellipse',x:80,y:80,w:120,h:60,color:'#137C72'};
const diamond=[[0.5,0],[1,0.5],[0.5,1],[0,0.5]];
const polygon={id:'p',type:'polygon',x:260,y:80,w:180,h:120,color:'#334D82',points:diamond};
const boardV2=(objects,extra={})=>board(objects,{schema:2,...extra});

test('schema 2 accepts v1 types plus ellipse/polygon in canonical order (01-1C shapes side)',()=>{
  assert.deepEqual(SUPPORTED_SCHEMAS,[1,2]);assert(Object.isFrozen(SUPPORTED_SCHEMAS));
  assert.deepEqual(SHAPE_TYPES,['ellipse','polygon']);assert.equal(MIN_POLYGON_POINTS,3);assert.equal(MAX_POLYGON_POINTS,64);
  const data=boardV2([rect,ellipse,{...polygon,extra:1},line,text,img],{orientation:'portrait'});
  const normalized=validateBoard(data);
  assert.equal(normalized.schema,2);assert.equal(normalized.orientation,'portrait');
  assert.deepEqual(normalized.objects.map(o=>o.type),['rect','ellipse','polygon','line','text','image']);
  assert.deepEqual(normalized.objects[1],{...ellipse,text:''});
  assert.deepEqual(normalized.objects[2],{...polygon,text:''});
  assert.notEqual(normalized.objects[2].points,diamond);
  assert.deepEqual(Object.keys(normalized.objects[2]),['id','type','x','y','w','h','color','text','points']);
  // v1 objects inside v2 keep exactly the v1 canonical form.
  assert.deepEqual(normalized.objects[0],validateBoard(board([rect])).objects[0]);
  assert.deepEqual(parseBoard(JSON.stringify(data)),normalized);
  // README v2 example.
  const readme='{"schema":2,"demo":true,"objects":[{"id":"circle","type":"ellipse","x":80,"y":80,"w":120,"h":120,"color":"#137C72"},{"id":"decision","type":"polygon","x":260,"y":80,"w":180,"h":120,"color":"#334D82","points":[[0.5,0],[1,0.5],[0.5,1],[0,0.5]]}]}';
  assert.deepEqual(parseBoard(readme).objects.map(o=>o.id),['circle','decision']);
  assert.equal(validateBoard(boardV2(Array.from({length:50},(_,i)=>({...ellipse,id:`e_${i}`})))).objects.length,50);
  // Unknown fields on v1 objects are still dropped, as in v1.
  assert.equal('points' in validateBoard(boardV2([{...rect,points:diamond}])).objects[0],false);
});

test('schema 2 fails closed: shape errors, v1-only boards, unknown types and invalid animation',()=>{
  // v1 never accepts the v2 shapes.
  for(const shape of [ellipse,polygon])assert.throws(()=>validateBoard(board([shape])),/id or type/);
  for(const bad of [{...rect,type:'star'},{...rect,type:'Ellipse'},{...ellipse,id:'a a'}])assert.throws(()=>validateBoard(boardV2([bad])),/id or type/);
  assert.throws(()=>validateBoard(boardV2([{...ellipse,w:0}])),/position or size/);
  assert.throws(()=>validateBoard(boardV2([{...polygon,color:'blue'}])),/color or text/);
  assert.throws(()=>validateBoard(boardV2([{...polygon,points:[[0,0],[1,1]]}])),/point count/);
  assert.throws(()=>validateBoard(boardV2([{...polygon,points:[[0,0],[1,0],[2,1]]}])),/polygon point/);
  assert.throws(()=>validateBoard(boardV2([{...polygon,points:[[0,0],[1,1],[1,0],[0,1]]}])),/simple/);
  assert.throws(()=>validateBoard(boardV2([ellipse,{...polygon,id:'e'}])),/Duplicate/);
  for(const bad of [null,[],false,'bad'])assert.throws(()=>validateBoard(boardV2([bad])),/Invalid board object/);
  assert.throws(()=>validateBoard(boardV2(new Array(51))),/Invalid Board JSON/);
  assert.throws(()=>validateBoard(boardV2([],{demo:false})),/Invalid Board JSON/);
  assert.throws(()=>validateBoard(boardV2([],{orientation:'square'})),/orientation/);
  const animation={durationMs:1000,keyframes:[{t:0},{t:1000}]};
  for(const object of [rect,ellipse,polygon,img])assert.equal(validateBoard(boardV2([{...object,animation}])).objects[0].animation.durationMs,1000);
  assert.throws(()=>validateBoard(boardV2([{...ellipse,animation:null}])),/Invalid animation/);
  assert.throws(()=>validateBoard(boardV2([{...rect,animation:{durationMs:0,keyframes:[{t:0},{t:1}]}}])),/durationMs/);
  // v1 keeps its unknown-field canonicalization for animation.
  assert.equal('animation' in validateBoard(board([{...rect,animation}])).objects[0],false);
});

test('renderBoard draws v2 shapes in array order via the shared drawObject',async()=>{
  const p=await prepareBoard(boardV2([rect,ellipse,polygon,{...rect,id:'top'}]));
  const {canvas,calls}=fixture();renderBoard(canvas,p,{width:1200,height:675,pixelRatio:1});
  const names=calls.map(c=>c[0]);
  const ellipseAt=names.indexOf('ellipse'),firstRect=names.indexOf('roundRect'),lastRect=names.lastIndexOf('roundRect');
  assert(firstRect<ellipseAt&&ellipseAt<lastRect,'paint order');
  assert.deepEqual(calls[ellipseAt],['ellipse',140,110,60,30,0,0,Math.PI*2]);
  assert(calls.some(c=>c[0]==='moveTo'&&c[1]===350&&c[2]===80));
  assert(calls.some(c=>c[0]==='lineTo'&&c[1]===440&&c[2]===140));
  assert(calls.some(c=>c[0]==='closePath'));
  assert(calls.some(c=>c[0]==='fillStyle'&&c[1]==='#334D82'));
  assert.equal(calls.filter(c=>c[0]==='save').length,calls.filter(c=>c[0]==='restore').length);
});

const imgSourceB='data:image/png;base64,efgh';
const blink={durationMs:3000,iterations:'infinite',keyframes:[{t:0,scaleY:1},{t:2700,scaleY:1},{t:2800,scaleY:0.1},{t:2900,scaleY:1},{t:3000,scaleY:1}]};

test('schema 2 animation is normalized in canonical order and re-validation is idempotent (01-1C)',()=>{
  assert.equal(MAX_ANIMATION_IMAGE_TOTAL_LENGTH,2_000_000);assert.equal(MAX_ANIMATION_IMAGE_KEYFRAMES,16);
  for(const fn of [normalizeAnimation,evaluateAnimation,staticAnimationState,animationImageSources,assertAnimationImageBudget,applyAnimationTransform])assert.equal(typeof fn,'function');
  // README blink example, on an ellipse.
  const data=boardV2([{id:'eye',type:'ellipse',x:150,y:100,w:40,h:50,color:'#137C72',animation:blink}]);
  const normalized=validateBoard(data);
  assert.deepEqual(Object.keys(normalized.objects[0]),['id','type','x','y','w','h','color','text','animation']);
  assert.deepEqual(normalized.objects[0].animation.keyframes[2],
    {t:2800,translateX:0,translateY:0,scaleX:1,scaleY:0.1,rotation:0,opacity:1});
  assert.deepEqual(validateBoard(normalized),normalized);
  assert.deepEqual(parseBoard(JSON.stringify(data)),normalized);
  // Polygon points precede animation; image src precedes animation.
  const poly=validateBoard(boardV2([{...polygon,animation:blink}])).objects[0];
  assert.deepEqual(Object.keys(poly),['id','type','x','y','w','h','color','text','points','animation']);
  const image=validateBoard(boardV2([{...img,animation:{durationMs:100,keyframes:[{t:0},{t:50,src:imgSourceB},{t:100,src:imgSourceB}]}}])).objects[0];
  assert.deepEqual(Object.keys(image),['id','type','x','y','w','h','color','text','src','animation']);
  // Canonical keyframes keep src only on an actual switch.
  assert.deepEqual(image.animation.keyframes.map(f=>f.src),[undefined,imgSourceB,undefined]);
  assert.deepEqual(validateBoard(boardV2([image])),boardV2([image]));
  // Static state is the t=0 appearance, not identity.
  const offset=validateBoard(boardV2([{...rect,animation:{durationMs:100,keyframes:[{t:0,translateX:30,opacity:0.5},{t:100}]}}])).objects[0];
  assert.equal(staticAnimationState(offset).translateX,30);
  assert.equal(evaluateAnimation(offset.animation,0).opacity,0.5);
});

test('schema 2 board-wide image budget charges authored occurrences through validateBoard',()=>{
  // 17 authored repeats of the same src exceed the 16-keyframe limit even
  // though the canonical form would keep a single switch.
  const repeat17={...img,animation:{durationMs:170,keyframes:Array.from({length:18},(_,i)=>({t:i*10,...(i>0?{src:imgSourceB}:{})}))}};
  assert.throws(()=>validateBoard(boardV2([repeat17])),/Too many animation image keyframes/);
  const repeat16={...img,animation:{durationMs:160,keyframes:Array.from({length:17},(_,i)=>({t:i*10,...(i>0?{src:imgSourceB}:{})}))}};
  const canonical=validateBoard(boardV2([repeat16]));
  assert.equal(canonical.objects[0].animation.keyframes.filter(f=>f.src!==undefined).length,1);
  assert.deepEqual(validateBoard(canonical),canonical);
  // Capacity: base plus 16 authored large sources exceed 2,000,000 chars.
  const prefix='data:image/png;base64,';
  const largeA=prefix+'a'.repeat(119976),largeB=prefix+'b'.repeat(119976);
  const over={...img,src:largeA,animation:{durationMs:160,keyframes:Array.from({length:17},(_,i)=>({t:i*10,...(i>0?{src:i%2?largeA:largeB}:{})}))}};
  assert.throws(()=>validateBoard(boardV2([over])),/exceed board capacity/);
  // A v1 board is not charged the v2 budget and drops animation as before.
  assert.equal('animation' in validateBoard(board([{...img,animation:repeat17.animation}])).objects[0],false);
});

test('prepareBoard pre-decodes keyframe images and renderBoard evaluates elapsed time',async()=>{
  const animated={...img,x:100,y:100,w:40,h:40,animation:{durationMs:100,keyframes:[{t:0,translateX:0},{t:50,src:imgSourceB},{t:100,translateX:100,rotation:90,opacity:0.5}]}};
  const eye={id:'eye',type:'ellipse',x:150,y:100,w:40,h:50,color:'#137C72',animation:blink};
  const loaded=[];
  const p=await prepareBoard(boardV2([animated,eye,rect]),{loadImage:async src=>{loaded.push(src);return {src};}});
  assert.deepEqual(loaded,[imgSource,imgSourceB]);
  assert.deepEqual([...p.images.keys()],[imgSource,imgSourceB]);
  // Default elapsed time is 0: base image, no translation yet.
  const f0=fixture();renderBoard(f0.canvas,p,{width:1200,height:675,pixelRatio:1});
  assert(f0.calls.some(c=>c[0]==='drawImage'&&c[1].src===imgSource));
  assert(!f0.calls.some(c=>c[0]==='drawImage'&&c[1].src===imgSourceB));
  // At the switch keyframe the pre-decoded second image is drawn, and the
  // transform is applied around the element center.
  const f1=fixture();renderBoard(f1.canvas,p,{width:1200,height:675,pixelRatio:1,elapsedMs:50});
  assert(f1.calls.some(c=>c[0]==='drawImage'&&c[1].src===imgSourceB));
  assert(f1.calls.some(c=>c[0]==='translate'&&c[1]===120&&c[2]===120));
  assert(f1.calls.some(c=>c[0]==='translate'&&c[1]===170&&c[2]===125));
  assert(f1.calls.some(c=>c[0]==='scale'&&c[1]===1&&c[2]===1));
  // Final finite frame holds; blink wraps to the next cycle at its boundary.
  const f2=fixture();renderBoard(f2.canvas,p,{width:1200,height:675,pixelRatio:1,elapsedMs:3000});
  assert(f2.calls.some(c=>c[0]==='drawImage'&&c[1].src===imgSourceB));
  assert(f2.calls.some(c=>c[0]==='rotate'&&Math.abs(c[1]-Math.PI/2)<1e-12));
  assert.equal(f2.calls.filter(c=>c[0]==='save').length,f2.calls.filter(c=>c[0]==='restore').length);
  for(const elapsedMs of [-1,NaN,Infinity,'50'])assert.throws(()=>renderBoard(f0.canvas,p,{elapsedMs}),/elapsed time/);
  await assert.rejects(prepareBoard(boardV2([animated]),{loadImage:async src=>{if(src===imgSourceB)throw new Error('Decode failed');return {src};}}),/Decode failed/);
});
