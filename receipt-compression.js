/* Hill receipt image size optimization. Only new uploads; never rewrites stored images. */
'use strict';
async function haailPrepareReceiptImage(file, mime) {
  const source={body:file,mime,size:file.size};
  mime=String(mime||'').toLowerCase();
  if (!['image/jpeg','image/png','image/webp','image/heic','image/heif'].includes(mime) || file.size<=350*1024) return source;
  let decoded=null, objectURL=null;
  try {
    if (typeof createImageBitmap==='function') {
      try { decoded=await createImageBitmap(file,{imageOrientation:'from-image'}); } catch (_) {}
    }
    if (!decoded) {
      objectURL=URL.createObjectURL(file);
      decoded=await new Promise((resolve,reject)=>{
        const img=new Image(); img.onload=()=>resolve(img); img.onerror=reject; img.src=objectURL;
      });
    }
    const w=decoded.naturalWidth||decoded.width,h=decoded.naturalHeight||decoded.height;
    if (!w||!h||!Number.isFinite(w*h)) return source;
    const scale=Math.min(1,4800/Math.max(w,h),Math.sqrt(4200000/(w*h)));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(w*scale)); canvas.height=Math.max(1,Math.round(h*scale));
    const ctx=canvas.getContext('2d',{alpha:false}); if(!ctx) return source;
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';ctx.drawImage(decoded,0,0,canvas.width,canvas.height);
    let best=null;
    for(const quality of [0.82,0.74,0.67]){
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));
      if(blob&&blob.type==='image/jpeg'&&blob.size>0&&(!best||blob.size<best.size)) best=blob;
      if(best&&best.size<=500*1024)break;
    }
    // Prefer a safe original over invalid / larger compressed output.
    if(!best||best.size>=file.size*0.94) return source;
    return {body:best,mime:'image/jpeg',size:best.size};
  } catch (_) {return source;}
  finally{
    if(decoded&&typeof decoded.close==='function')decoded.close();
    if(objectURL)URL.revokeObjectURL(objectURL);
  }
}
