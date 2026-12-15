import { clamp, defaults, enhance, geometry, validQuad, warp, type Point } from './scan'

let bitmap: ImageBitmap | undefined

self.onmessage = async ({data}: MessageEvent<{file:File; points:Point[]; mode:string}>) => {
  try {
    bitmap ??= await createImageBitmap(data.file)
    const {width:w,height:h} = bitmap
    if (w*h>32000000 || Math.max(w,h)>16384) throw Error('图片过大，请先缩小图片')
    const xs=data.points.map(p=>p.x), ys=data.points.map(p=>p.y)
    if (xs.length<3) throw Error('没有有效识别框，请手动框选')
    const minX=Math.min(...xs), maxX=Math.max(...xs), minY=Math.min(...ys), maxY=Math.max(...ys)
    const pad=Math.max(2,Math.round(Math.min(maxX-minX,maxY-minY)*.12))
    const left=clamp(Math.floor(minX)-pad,0,w), top=clamp(Math.floor(minY)-pad,0,h)
    const width=clamp(Math.ceil(maxX)+pad,0,w)-left, height=clamp(Math.ceil(maxY)+pad,0,h)-top
    if (width<4 || height<4) throw Error('选区无效，请手动框选')
    const zoom=Math.min(2,3000/Math.max(width,height),Math.sqrt(4000000/(width*height)))
    const canvas=new OffscreenCanvas(Math.max(1,Math.round(width*zoom)),Math.max(1,Math.round(height*zoom)))
    const ctx=canvas.getContext('2d')!
    ctx.fillStyle='white'
    ctx.fillRect(0,0,canvas.width,canvas.height)
    ctx.imageSmoothingQuality='high'
    ctx.drawImage(bitmap,left,top,width,height,0,0,canvas.width,canvas.height)
    const settings=defaults()
    const center={x:(minX+maxX)/2,y:(minY+maxY)/2}
    const corners=data.points.map(p=>({
      x:clamp((p.x-left+Math.sign(p.x-center.x)*pad)/width),
      y:clamp((p.y-top+Math.sign(p.y-center.y)*pad)/height)
    }))
    if (validQuad(corners)) settings.corners=corners
    const geo=geometry(canvas.width,canvas.height,settings,3000)
    const pixels=warp(ctx.getImageData(0,0,canvas.width,canvas.height).data,canvas.width,canvas.height,geo)
    if (data.mode!=='plain') {
      settings.contrast=22
      settings.sharpen=45
      settings.denoise=25
      settings.binary=data.mode==='binary'
      enhance(pixels,geo.outW,geo.outH,settings)
    }
    const border=18
    const out=new OffscreenCanvas(geo.outW+border*2,geo.outH+border*2)
    const dest=out.getContext('2d')!
    dest.fillStyle='white'
    dest.fillRect(0,0,out.width,out.height)
    dest.putImageData(new ImageData(pixels,geo.outW,geo.outH),border,border)
    self.postMessage({blob:await out.convertToBlob({type:'image/png'})})
  } catch (e) { self.postMessage({error:String(e)}) }
}
