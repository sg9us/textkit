/* Offline image cleaning. No fetch, imports, telemetry, or external dependencies. */
'use strict';
const CleanerCore = (() => {
  const MAX_FILE = 64 * 1024 * 1024, MAX_PIXELS = 25_000_000;
  const encoder = new TextEncoder();
  const signature = new Uint8Array([137,80,78,71,13,10,26,10]);
  const table = Uint32Array.from({length:256}, (_, n) => {
    for (let i=0; i<8; i++) n = (n & 1) ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const b of bytes) crc = table[(crc ^ b) & 255] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }
  const text = (a, start, length) => String.fromCharCode(...a.subarray(start, start+length));
  const view = a => new DataView(a.buffer, a.byteOffset, a.byteLength);
  const fail = message => { throw new Error(message); };
  function sizeCheck(w,h) {
    if (!w || !h || w > 16384 || h > 16384 || w*h > MAX_PIXELS)
      fail('이미지가 너무 큽니다. 최대 2,500만 화소, 한 변 16,384픽셀까지 지원합니다.');
  }
  function sniff(a) {
    if (a.length >= 8 && signature.every((b,i) => a[i] === b)) return 'png';
    if (a.length >= 3 && a[0]===255 && a[1]===216 && a[2]===255) return 'jpeg';
    if (a.length >= 12 && text(a,0,4)==='RIFF' && text(a,8,4)==='WEBP') return 'webp';
    fail('PNG, JPG, JPEG, WEBP 이미지 파일만 지원합니다.');
  }
  function exifOrientation(a) {
    if (text(a,0,6)==='Exif\0\0') a=a.subarray(6);
    if (a.length<8) fail('EXIF 정보가 손상되어 이미지 방향을 확인할 수 없습니다.');
    const le=text(a,0,2)==='II', d=view(a);
    if ((!le && text(a,0,2)!=='MM') || d.getUint16(2,le)!==42) fail('잘못된 EXIF 정보입니다.');
    const offset=d.getUint32(4,le);
    if (offset>a.length-2) fail('잘못된 EXIF 정보입니다.');
    const count=d.getUint16(offset,le);
    if (offset+2+count*12>a.length) fail('잘못된 EXIF 정보입니다.');
    for (let i=0; i<count; i++) {
      const p=offset+2+i*12;
      if (d.getUint16(p,le)===274) {
        if (d.getUint16(p+2,le)!==3 || d.getUint32(p+4,le)!==1) fail('잘못된 EXIF 방향 정보입니다.');
        const v=d.getUint16(p+8,le);
        if (v<1 || v>8) fail('잘못된 EXIF 방향 정보입니다.');
        return v;
      }
    }
    return 1;
  }
  function parsePNG(a) {
    const d=view(a), chunks=[], idat=[];
    let p=8, header, palette, transparency, orientation=1, ended=false;
    while (p+12<=a.length) {
      const len=d.getUint32(p), type=text(a,p+4,4), end=p+12+len;
      if (end>a.length) fail('PNG 파일이 잘렸거나 손상되었습니다.');
      if (crc32(a.subarray(p+4,p+8+len))!==d.getUint32(p+8+len)) fail('PNG 무결성 검사에 실패했습니다. 파일이 손상되었습니다.');
      const body=a.subarray(p+8,p+8+len);
      if (!header && type!=='IHDR') fail('PNG 헤더가 없습니다.');
      if (type==='IHDR') {
        if (header || len!==13) fail('잘못된 PNG 헤더입니다.');
        header=body;
      } else if (type==='acTL' || type==='fcTL' || type==='fdAT') {
        fail('애니메이션 PNG는 프레임 손실 방지를 위해 처리하지 않습니다.');
      } else if (type==='PLTE') palette=body;
      else if (type==='tRNS') transparency=body;
      else if (type==='eXIf') orientation=exifOrientation(body);
      else if (type==='IDAT') idat.push(body);
      else if (type==='IEND') { if (len) fail('잘못된 PNG 끝 표시입니다.'); ended=true; break; }
      else if ((a[p+4]&32)===0) fail('지원하지 않는 PNG 구조입니다.');
      chunks.push(type); p=end;
    }
    if (!header || !ended || !idat.length) fail('완전한 PNG 파일이 아닙니다.');
    const h=view(header), width=h.getUint32(0), height=h.getUint32(4), depth=header[8], color=header[9];
    sizeCheck(width,height);
    const allowed={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};
    if (!allowed[color]?.includes(depth) || header[10] || header[11] || header[12]>1) fail('지원하지 않는 PNG 형식입니다.');
    if (color===3 && (!palette || !palette.length || palette.length%3 || palette.length>768)) fail('PNG 팔레트가 잘못되었습니다.');
    if (transparency && ((color===0 && transparency.length!==2) || (color===2 && transparency.length!==6) ||
      (color===3 && transparency.length>palette.length/3) || color===4 || color===6)) fail('PNG 투명도 정보가 잘못되었습니다.');
    return {width,height,depth,color,palette,transparency,orientation,idat,interlace:header[12]};
  }
  async function inflate(parts, expected) {
    const reader=new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    const out=new Uint8Array(expected); let pos=0;
    try {
      while (true) {
        const {value,done}=await reader.read(); if (done) break;
        if (pos+value.length>expected) { await reader.cancel(); fail('PNG 압축 데이터의 크기가 올바르지 않습니다.'); }
        out.set(value,pos); pos+=value.length;
      }
    } finally { reader.releaseLock(); }
    if (pos!==expected) fail('PNG 압축 데이터가 불완전합니다.');
    return out;
  }
  function paeth(a,b,c) {
    const p=a+b-c, pa=Math.abs(p-a), pb=Math.abs(p-b), pc=Math.abs(p-c);
    return pa<=pb && pa<=pc ? a : pb<=pc ? b : c;
  }
  function orient(rgba,w,h,o) {
    if (o===1) return {rgba,width:w,height:h};
    const width=o>=5?h:w, height=o>=5?w:h, out=new Uint8Array(rgba.length);
    for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
      let dx=x,dy=y;
      switch(o) {
        case 2: dx=w-1-x; break;
        case 3: dx=w-1-x; dy=h-1-y; break;
        case 4: dy=h-1-y; break;
        case 5: dx=y; dy=x; break;
        case 6: dx=h-1-y; dy=x; break;
        case 7: dx=h-1-y; dy=w-1-x; break;
        case 8: dx=y; dy=w-1-x; break;
      }
      const src=(y*w+x)*4, dst=(dy*width+dx)*4;
      out[dst]=rgba[src]; out[dst+1]=rgba[src+1]; out[dst+2]=rgba[src+2]; out[dst+3]=rgba[src+3];
    }
    return {rgba:out,width,height};
  }
  async function decodePNG(a) {
    const info=parsePNG(a), {width:w,height:h,depth,color,palette,transparency:t}=info;
    const channels={0:1,2:3,3:1,4:2,6:4}[color], bits=channels*depth, bpp=Math.max(1,Math.ceil(bits/8));
    const passes=(info.interlace ? [[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]] : [[0,0,1,1]])
      .map(([x,y,dx,dy])=>({x,y,dx,dy,w:Math.max(0,Math.ceil((w-x)/dx)),h:Math.max(0,Math.ceil((h-y)/dy))}))
      .filter(p=>p.w && p.h);
    const expected=passes.reduce((n,p)=>n+p.h*(1+Math.ceil(p.w*bits/8)),0);
    const raw=await inflate(info.idat,expected), rgba=new Uint8Array(w*h*4);
    const tv=t ? view(t) : null, max=(1<<Math.min(depth,8))-1;
    let pos=0;
    for (const pass of passes) {
      const rowBytes=Math.ceil(pass.w*bits/8); let previous=new Uint8Array(rowBytes);
      for(let y=0;y<pass.h;y++) {
        const filter=raw[pos++]; if(filter>4) fail('PNG 필터가 잘못되었습니다.');
        const row=raw.subarray(pos,pos+rowBytes); pos+=rowBytes;
        for(let i=0;i<rowBytes;i++) {
          const left=i>=bpp?row[i-bpp]:0, up=previous[i], ul=i>=bpp?previous[i-bpp]:0;
          row[i]=(row[i]+(filter===0?0:filter===1?left:filter===2?up:filter===3?Math.floor((left+up)/2):paeth(left,up,ul)))&255;
        }
        const sample=n=>depth===16 ? row[n*2]*256+row[n*2+1] : depth===8 ? row[n] : (row[(n*depth)>>3]>>(8-depth-(n*depth)%8))&max;
        const byte=n=>depth===16 ? n>>>8 : depth===8 ? n : Math.round(n*255/max);
        for(let x=0;x<pass.w;x++) {
          const q=x*channels, dest=((pass.y+y*pass.dy)*w+pass.x+x*pass.dx)*4;
          let r,g,b,alpha=255;
          if (color===3) {
            const index=sample(q); if(index*3+2>=palette.length) fail('PNG 팔레트 색상 번호가 잘못되었습니다.');
            r=palette[index*3];g=palette[index*3+1];b=palette[index*3+2];alpha=t && index<t.length?t[index]:255;
          } else if(color===0 || color===4) {
            const gray=sample(q);r=g=b=byte(gray);
            alpha=color===4?byte(sample(q+1)):tv && gray===tv.getUint16(0)?0:255;
          } else {
            const rr=sample(q),gg=sample(q+1),bb=sample(q+2);
            r=byte(rr);g=byte(gg);b=byte(bb);
            alpha=color===6?byte(sample(q+3)):tv && rr===tv.getUint16(0) && gg===tv.getUint16(2) && bb===tv.getUint16(4)?0:255;
          }
          rgba[dest]=r;rgba[dest+1]=g;rgba[dest+2]=b;rgba[dest+3]=alpha;
        }
        previous=row;
      }
    }
    return {...orient(rgba,w,h,info.orientation),note:depth===16?'16비트 → 8비트 PNG':''};
  }
  function checkWebP(a) {
    const d=view(a), end=d.getUint32(4,true)+8; let p=12,w=0,h=0,orientation=1;
    const chunks=[];
    if (end>a.length) fail('WEBP 파일이 잘렸습니다.');
    while(p+8<=end) {
      const kind=text(a,p,4),n=d.getUint32(p+4,true),q=p+8;
      if(q+n>end) fail('WEBP 파일이 손상되었습니다.');
      if(kind==='ANIM'||kind==='ANMF'||(kind==='VP8X' && n>=1 && (a[q]&2))) fail('애니메이션 WEBP는 프레임 손실 방지를 위해 처리하지 않습니다.');
      if(kind==='VP8X' && n>=10) {w=1+a[q+4]+(a[q+5]<<8)+(a[q+6]<<16);h=1+a[q+7]+(a[q+8]<<8)+(a[q+9]<<16);}
      if(!w && kind==='VP8 ' && n>=10) {w=d.getUint16(q+6,true)&16383;h=d.getUint16(q+8,true)&16383;}
      if(!w && kind==='VP8L' && n>=5 && a[q]===47) {const v=d.getUint32(q+1,true);w=(v&16383)+1;h=((v>>>14)&16383)+1;}
      if(kind==='EXIF') orientation=exifOrientation(a.subarray(q,q+n));
      else {
        const data=a.slice(p,q+n+(n&1));
        if(kind==='VP8X' && n>=1) data[8]&=~8;
        chunks.push(data);
      }
      p=q+n+(n&1);
    }
    sizeCheck(w,h);
    const length=12+chunks.reduce((sum,c)=>sum+c.length,0),header=new Uint8Array(12);
    header.set(encoder.encode('RIFF'));view(header).setUint32(4,length-8,true);header.set(encoder.encode('WEBP'),8);
    return {parts:[header,...chunks],orientation};
  }
  function checkJPEG(a) {
    const d=view(a);let p=2;
    while(p<a.length) {
      if(a[p++]!==255) fail('JPEG 파일 구조가 잘못되었습니다.');
      while(a[p]===255) p++;
      const marker=a[p++]; if(marker===218 || marker===217) break;
      if(marker===1 || (marker>=208 && marker<=215)) continue;
      if(p+2>a.length) break;
      const len=d.getUint16(p);if(len<2 || p+len>a.length) fail('JPEG 파일이 잘렸습니다.');
      if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)) {
        if(len<8) fail('JPEG 헤더가 잘못되었습니다.');
        sizeCheck(d.getUint16(p+5),d.getUint16(p+3));return;
      }
      p+=len;
    }
    fail('JPEG 크기를 확인할 수 없습니다.');
  }
  async function decodeBrowser(a,kind) {
    let webp;
    if(kind==='webp') webp=checkWebP(a); else checkJPEG(a);
    const image=await createImageBitmap(new Blob(webp?webp.parts:[a],{type:kind==='webp'?'image/webp':'image/jpeg'}),
      {imageOrientation:'from-image',premultiplyAlpha:'none',colorSpaceConversion:'none'});
    try {
      sizeCheck(image.width,image.height);
      const canvas=new OffscreenCanvas(image.width,image.height),context=canvas.getContext('2d',{willReadFrequently:true});
      if(!context) fail('브라우저의 이미지 처리 기능을 사용할 수 없습니다.');
      context.drawImage(image,0,0);
      const rgba=context.getImageData(0,0,image.width,image.height).data;
      return {...orient(rgba,image.width,image.height,webp?webp.orientation:1),note:kind==='webp'?'WEBP → PNG':'JPG → PNG'};
    } finally {image.close();}
  }
  function chunk(type,data) {
    const out=new Uint8Array(data.length+12),d=view(out);
    d.setUint32(0,data.length);out.set(encoder.encode(type),4);out.set(data,8);
    d.setUint32(out.length-4,crc32(out.subarray(4,out.length-4)));return out;
  }
  async function encodePNG(rgba,width,height) {
    const stride=width*4, rows=new Uint8Array(height*(stride+1));
    for(let y=0;y<height;y++) {
      const start=y*(stride+1);rows[start]=1;
      for(let x=0;x<stride;x++) rows[start+1+x]=(rgba[y*stride+x]-(x>=4?rgba[y*stride+x-4]:0))&255;
    }
    const compressed=new Uint8Array(await new Response(new Blob([rows]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
    const header=new Uint8Array(13),d=view(header);d.setUint32(0,width);d.setUint32(4,height);header[8]=8;header[9]=6;
    return new Uint8Array(await new Blob([signature,chunk('IHDR',header),chunk('IDAT',compressed),chunk('IEND',new Uint8Array())]).arrayBuffer());
  }
  async function clean(buffer) {
    const a=new Uint8Array(buffer);if(a.length>MAX_FILE) fail('파일 하나당 64MB까지 지원합니다.');
    const kind=sniff(a), decoded=kind==='png'?await decodePNG(a):await decodeBrowser(a,kind);
    for(let p=3;p<decoded.rgba.length;p+=4) {const alpha=decoded.rgba[p];decoded.rgba[p]=alpha<254?alpha&254:255;}
    const output=await encodePNG(decoded.rgba,decoded.width,decoded.height);
    return {buffer:output.buffer,crc:crc32(output),width:decoded.width,height:decoded.height,note:decoded.note};
  }
  return {clean,crc32,parsePNG,decodePNG,encodePNG,orient,MAX_FILE};
})();
globalThis.CleanerCore=CleanerCore;

self.onmessage=async event=>{
  try {const result=await CleanerCore.clean(event.data);self.postMessage({ok:true,...result},[result.buffer]);}
  catch(error) {self.postMessage({ok:false,error:error.message || '이미지를 처리하지 못했습니다.'});}
};

