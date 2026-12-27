import test from 'node:test';
import assert from 'node:assert/strict';
import {boardDimensions, fitViewport, validateBoard, validateImageSource, parseBoard, prepareBoard, renderBoard, wrapText} from '../src/index.mjs';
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
  for(const schema of [0,2,'1',undefined])assert.throws(()=>validateBoard(board([],{schema})),/Unsupported/);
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

function fixture({initialWidth=1,initialHeight=1,noContext=false}={}){
  const calls=[];const ctx=new Proxy({}, {get:(o,k)=> k==='measureText'?value=>({width:Array.from(value).length*8}): (...args)=>calls.push([k,...args]),set:(o,k,v)=>{calls.push([k,v]);return true;}});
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
