import { automatic, enhance, geometry, luminance, paper, warp, type Settings } from './scan'

let original: ImageBitmap
let preview: ImageData

function pixels(limit: number) {
  const scale = Math.min(1,limit/Math.max(original.width,original.height),
    Math.sqrt(12000000/(original.width*original.height)))
  const w = Math.max(1,Math.round(original.width*scale)), h = Math.max(1,Math.round(original.height*scale))
  const ctx = new OffscreenCanvas(w,h).getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0,0,w,h)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(original,0,0,w,h)
  return ctx.getImageData(0,0,w,h)
}

self.onmessage = async ({data}: MessageEvent<{id:number; file?:File; settings:Settings; final:boolean}>) => {
  const {id,file,settings,final} = data
  try {
    if (file) {
      original = await createImageBitmap(file)
      if (original.width*original.height>32000000 || Math.max(original.width,original.height)>16384) {
        throw Error('图片过大，请缩小至 3200 万像素以内，单边不超过 16384 像素')
      }
      const sample = pixels(640)
      const gray = luminance(sample.data)
      preview = pixels(1500)
      self.postMessage({id, auto:automatic(gray,sample.width,sample.height),
        corners:paper(gray,sample.width,sample.height), width:original.width,height:original.height})
      return
    }
    const {data:src,width:w,height:h} = final ? pixels(6000) : preview
    const geo = geometry(w,h,settings,final?6000:1152)
    const {outW,outH,matrix} = geo
    const result = warp(src,w,h,geo)
    enhance(result,outW,outH,settings)
    const canvas = new OffscreenCanvas(outW,outH)
    canvas.getContext('2d')!.putImageData(new ImageData(result,outW,outH),0,0)
    const blob = await canvas.convertToBlob({type:'image/png'})
    const mapping = matrix.map((v,i) => i<3 ? v*original.width/w : i<6 ? v*original.height/h : v)
    self.postMessage({ id, blob, matrix:mapping, width:outW, height:outH })
  } catch (e) {
    self.postMessage({id,error:e instanceof Error ? e.message : String(e)})
  }
}
