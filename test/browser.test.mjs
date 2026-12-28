// A real Chromium test with no runtime or test package dependency.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';

const browserHtml=`<!doctype html><meta charset=utf-8><title>Board JSON v1 Canvas proof</title><canvas id="board"></canvas><pre id="result">pending</pre><script type="module">
import {prepareBoard,renderBoard,validateBoard} from '/src/index.mjs';
const result=document.querySelector('#result');
const assert=(condition,label)=>{if(!condition)throw new Error(label);};
const canvas=document.querySelector('#board');
const ctx=canvas.getContext('2d');
const pixel=(x,y)=>Array.from(ctx.getImageData(x,y,1,1).data);
const is=(x,y,color)=>pixel(x,y).join(',')===color.join(',');
const base=(objects,orientation)=>({schema:1,demo:true,objects,...orientation&&{orientation}});
try {
  const glyph=document.createElement('canvas');glyph.width=2;glyph.height=2;const g=glyph.getContext('2d');g.fillStyle='#0000ff';g.fillRect(0,0,2,2);
  const objects=[
    {id:'bg',type:'rect',x:0,y:0,w:1200,h:675,color:'#e8f1fb'},
    {id:'r',type:'rect',x:100,y:100,w:200,h:100,color:'#ff0000'},
    {id:'l',type:'line',x:350,y:100,w:100,h:100,color:'#00aa00'},
    {id:'i',type:'image',x:500,y:100,w:100,h:100,src:glyph.toDataURL('image/png')},
    {id:'t',type:'text',x:100,y:300,w:120,h:30,text:'Board <b>JSON</b> 你好'},
    {id:'top',type:'rect',x:150,y:130,w:70,h:40,color:'#224466'}];
  const p=await prepareBoard(base(objects));
  renderBoard(canvas,p,{width:1200,height:675,pixelRatio:1});
  assert(canvas.width===1200&&canvas.height===675,'landscape size');
  assert(is(120,125,[255,0,0,255]),'rect fill');
  assert(is(180,145,[34,68,102,255]),'later object over earlier object');
  assert(is(400,150,[0,170,0,255]),'line pixel');
  assert(is(550,150,[0,0,255,255]),'image decoded');
  let textPixels=0;for(let y=300;y<360;y++)for(let x=100;x<220;x++){const p=pixel(x,y);if(p[0]<140&&p[1]<140&&p[2]<170)textPixels++;}
  assert(textPixels>20,'plain text paint');
  assert(document.querySelectorAll('b').length===0,'HTML is not interpreted');
  const v=renderBoard(canvas,p,{width:800,height:800,pixelRatio:2});
  assert(canvas.width===1600&&canvas.height===1600,'high DPI backing size');
  assert(v.top===175&&v.left===0,'aspect-fit placement');
  assert(is(800,20,[255,255,255,255]),'full viewport background');
  assert(is(160,500,[255,0,0,255]),'scaled red rectangle');
  // Six visible lines from LF, CRLF, CR and Unicode line separators.
  const multiline=await prepareBoard(base([{id:'multi',type:'text',x:100,y:100,w:100,h:20,color:'#000000',text:'A'+String.fromCodePoint(13,10)+'B'+String.fromCodePoint(13)+'C'+String.fromCodePoint(10)+'D'+String.fromCodePoint(0x2028)+'E'+String.fromCodePoint(0x2029)+'F'}]));
  renderBoard(canvas,multiline,{width:1200,height:675,pixelRatio:1,style:{lineHeight:1.5}});
  for(let i=0;i<6;i++){
    let ink=0;for(let y=100+30*i;y<120+30*i;y++)for(let x=100;x<140;x++)if(pixel(x,y)[0]<160)ink++;
    assert(ink>5,'multiline ink on line '+(i+1));
  }
  let invalidBase64=false;try{validateBoard(base([{...objects[3],src:'data:image/png;base64,a'}]));}catch{invalidBase64=true;}
  assert(invalidBase64,'malformed Base64 structure rejected synchronously');
  const portrait=await prepareBoard(base([{id:'portrait',type:'rect',x:0,y:0,w:675,h:1200,color:'#117755'}],'portrait'));
  const pview=renderBoard(canvas,portrait,{width:1200,height:675,pixelRatio:1});
  assert(pview.scale===0.5625&&pview.left>400,'portrait fit');
  assert(is(600,200,[17,119,85,255])&&is(100,200,[255,255,255,255]),'portrait pixels');
  let rejected=false;try{await prepareBoard(base([{...objects[3],src:'data:image/png;base64,abcd'}]));}catch{rejected=true;}
  assert(rejected,'malformed image decode rejected');
  assert(is(600,200,[17,119,85,255]),'failed decode did not change existing canvas');
  rejected=false;try{validateBoard({...base([]),schema:3});}catch{rejected=true;}
  assert(rejected,'unsupported schema fails closed');
  // 01-1C: schema 2 ellipse and polygon through the shared validateBoard/renderBoard.
  const shapes=await prepareBoard({schema:2,demo:true,objects:[
    {id:'e',type:'ellipse',x:100,y:100,w:200,h:100,color:'#ff0000'},
    {id:'p',type:'polygon',x:400,y:100,w:200,h:200,color:'#0000ff',points:[[0.5,0],[1,1],[0,1]]},
    {id:'over',type:'rect',x:180,y:140,w:40,h:20,color:'#00aa00'}]});
  renderBoard(canvas,shapes,{width:1200,height:675,pixelRatio:1});
  assert(is(120,150,[255,0,0,255])&&is(280,150,[255,0,0,255]),'ellipse fill');
  assert(is(105,105,[255,255,255,255])&&is(295,195,[255,255,255,255]),'outside ellipse corners');
  assert(is(200,150,[0,170,0,255]),'later object over ellipse');
  assert(is(500,250,[0,0,255,255])&&is(500,120,[0,0,255,255]),'polygon fill');
  assert(is(420,120,[255,255,255,255])&&is(580,120,[255,255,255,255]),'outside polygon');
  rejected=false;try{validateBoard({schema:2,demo:true,objects:[{id:'a',type:'ellipse',x:0,y:0,w:10,h:10,animation:{durationMs:0,keyframes:[{t:0},{t:1000}]}}]});}catch{rejected=true;}
  assert(rejected,'invalid animation fails closed');
  // 01-1C animation side: rotation, image switching and t=0 static state
  // through the shared validateBoard/prepareBoard/renderBoard.
  const redGlyph=document.createElement('canvas');redGlyph.width=2;redGlyph.height=2;const rg=redGlyph.getContext('2d');rg.fillStyle='#ff0000';rg.fillRect(0,0,2,2);
  const animated=await prepareBoard({schema:2,demo:true,objects:[
    {id:'bar',type:'rect',x:100,y:100,w:200,h:40,color:'#ff0000',
     animation:{durationMs:100,keyframes:[{t:0,rotation:0},{t:100,rotation:90}]}},
    {id:'pic',type:'image',x:400,y:100,w:100,h:100,src:glyph.toDataURL('image/png'),
     animation:{durationMs:100,keyframes:[{t:0},{t:50,src:redGlyph.toDataURL('image/png')},{t:100}]}},
    {id:'eye',type:'ellipse',x:600,y:100,w:100,h:100,color:'#00aa00',
     animation:{durationMs:100,keyframes:[{t:0,scaleY:1},{t:50,scaleY:0.1},{t:100,scaleY:1}]}}]});
  // Default render is the t=0 static appearance.
  renderBoard(canvas,animated,{width:1200,height:675,pixelRatio:1});
  assert(is(110,120,[255,0,0,255])&&is(200,50,[255,255,255,255]),'t=0 horizontal bar');
  assert(is(450,150,[0,0,255,255]),'t=0 base image');
  assert(is(650,110,[0,170,0,255]),'t=0 open eye');
  renderBoard(canvas,animated,{width:1200,height:675,pixelRatio:1,elapsedMs:50});
  assert(is(450,150,[255,0,0,255]),'keyframe image switch at t=50');
  assert(is(650,110,[255,255,255,255])&&is(650,150,[0,170,0,255]),'blink scaleY at t=50');
  renderBoard(canvas,animated,{width:1200,height:675,pixelRatio:1,elapsedMs:100});
  assert(is(200,50,[255,0,0,255])&&is(110,120,[255,255,255,255]),'rotated bar holds final frame');
  assert(is(450,150,[255,0,0,255]),'switched image holds final frame');
  // Japanese fallback glyphs paint above the 'top' baseline line; their tops
  // must not be cut flat at y, including at the board top. English ink starts
  // below y and keeps its position.
  const tops=await prepareBoard(base([
    {id:'ja-top',type:'text',x:100,y:0,w:600,h:100,color:'#000000',text:'利用状況'},
    {id:'ja',type:'text',x:100,y:200,w:600,h:100,color:'#000000',text:'記録合計'},
    {id:'en',type:'text',x:100,y:400,w:600,h:100,color:'#000000',text:'Board JSON'}]));
  renderBoard(canvas,tops,{width:1200,height:675,pixelRatio:1});
  const rowInk=y=>{let n=0;for(let x=100;x<700;x++)if(pixel(x,y)[0]<160)n++;return n;};
  const inkTop=(from,to)=>{for(let y=from;y<to;y++)if(rowInk(y)>0)return y;return -1;};
  assert(rowInk(0)<40,'japanese ink not clipped flat at board top: '+rowInk(0));
  assert(inkTop(0,100)>=0&&inkTop(0,100)<=15,'japanese ink top at board top: '+inkTop(0,100));
  assert(rowInk(200)<40,'japanese ink not clipped flat at y: '+rowInk(200));
  assert(inkTop(200,300)>=200&&inkTop(200,300)<=215,'japanese ink top near y: '+inkTop(200,300));
  assert(rowInk(400)===0&&inkTop(400,500)>400&&inkTop(400,500)<=430,'english ink top below y unchanged: '+inkTop(400,500));
  result.textContent='PASS: landscape, portrait, text, image, paint order, DPR, invalid inputs, v2 shapes, v2 animation, text tops';
}catch(error){result.textContent='FAIL: '+error.stack;}
</script>`;

test('real Chromium renders and validates v1 and v2 Board JSON scenes',async()=>{
  const root=fileURLToPath(new URL('..',import.meta.url));
  const server=createServer(async(req,res)=>{
    if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(browserHtml);return;}
    if(/^\/src\/[a-z]+\.mjs$/.test(req.url)){
      try{const data=await readFile(join(root,req.url));res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});res.end(data);}
      catch{res.writeHead(404);res.end();}
      return;
    }
    res.writeHead(404);res.end();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    const url='http://127.0.0.1:'+server.address().port+'/';
    const child=spawn(process.env.CHROMIUM_PATH||'chromium',['--headless','--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--no-first-run','--virtual-time-budget=15000','--dump-dom',url]);
    let stdout='',stderr='';child.stdout.setEncoding('utf8').on('data',s=>stdout+=s);child.stderr.setEncoding('utf8').on('data',s=>stderr+=s);
    const code=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',resolve);});
    assert.equal(code,0,stderr.slice(-2000));
    assert.match(stdout,/<pre id="result">PASS: landscape, portrait, text, image, paint order, DPR, invalid inputs, v2 shapes, v2 animation, text tops<\/pre>/,stdout.slice(0,3000));
  }finally{await new Promise(resolve=>server.close(resolve));}
});
