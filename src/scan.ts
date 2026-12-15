import type { Page } from './document.ts'
export type Point = { x: number; y: number }
export const fullFrame = (): Point[] => [{x:0,y:0},{x:1,y:0},{x:1,y:1},{x:0,y:1}]
export const defaults = () => ({
  brightness: 0, contrast: 0, denoise: 0, sharpen: 0, grayscale: false,
  binary: false, threshold: 12, rotate: 0, tilt: 0, corners: fullFrame()
})
export type Settings = ReturnType<typeof defaults>
export const clamp = (v: number, min = 0, max = 1) => Math.min(max, Math.max(min, v))

export function validQuad(points: Point[]) {
  return points.length === 4 && points.every((a, i) => {
    const b = points[(i+1)%4], c = points[(i+2)%4]
    return a.x >= 0 && a.x <= 1 && a.y >= 0 && a.y <= 1 &&
      (b.x-a.x)*(c.y-b.y)-(b.y-a.y)*(c.x-b.x) > 0.003
  })
}

// Inverse homography from the unit square to the four source points.
export function geometry(w: number, h: number, settings: Settings, limit: number) {
  if (!validQuad(settings.corners)) throw Error('四角不能交叉或太靠近，请重新调整')
  const [a,b,c,d] = settings.corners.map(p => ({x:p.x*w, y:p.y*h}))
  const length = (p: Point,q: Point) => Math.hypot(p.x-q.x,p.y-q.y)
  const width = Math.max(length(a,b),length(d,c)), height = Math.max(length(a,d),length(b,c))
  const dx = a.x-b.x+c.x-d.x, dy = a.y-b.y+c.y-d.y
  const det = (b.x-c.x)*(d.y-c.y)-(d.x-c.x)*(b.y-c.y)
  const g = (dx*(d.y-c.y)-dy*(d.x-c.x))/det
  const k = ((b.x-c.x)*dy-(b.y-c.y)*dx)/det
  const rad = (settings.rotate+settings.tilt)*Math.PI/180
  const cos = Math.cos(rad), sin = Math.sin(rad)
  const rw = Math.abs(width*cos)+Math.abs(height*sin)
  const rh = Math.abs(width*sin)+Math.abs(height*cos)
  const scale = Math.min(1,limit/Math.max(rw,rh),Math.sqrt(12000000/(rw*rh)))
  const outW = Math.max(1,Math.round(rw*scale)), outH = Math.max(1,Math.round(rh*scale))
  // Inverse rotation, including the padding required to retain all corners.
  const ux = cos*rw/outW/width, uy = sin*rh/outH/width
  const vx = -sin*rw/outW/height, vy = cos*rh/outH/height
  const u0 = (1-ux*outW-uy*outH)/2, v0 = (1-vx*outW-vy*outH)/2
  function row(p: number,q: number,r: number) {
    return [p*ux+q*vx,p*uy+q*vy,p*u0+q*v0+r]
  }
  const matrix = [
    ...row((1+g)*b.x-a.x,(1+k)*d.x-a.x,a.x),
    ...row((1+g)*b.y-a.y,(1+k)*d.y-a.y,a.y),
    ...row(g,k,1)
  ]
  return {outW,outH,matrix,ux,uy,vx,vy,u0,v0}
}

export function project(m: number[], x: number, y: number) {
  const z = m[6]*x+m[7]*y+m[8]
  return { x:(m[0]*x+m[1]*y+m[2])/z, y:(m[3]*x+m[4]*y+m[5])/z }
}

export function warp(src: Uint8ClampedArray, w: number, h: number, geo: ReturnType<typeof geometry>) {
  const {outW,outH,matrix:m,ux,uy,vx,vy,u0,v0} = geo
  const pixels = new Uint8ClampedArray(outW*outH*4).fill(255)
  for (let j=0;j<outH;j++) {
    const y = j+0.5
    for (let i=0;i<outW;i++) {
      const x = i+0.5, u = ux*x+uy*y+u0, v = vx*x+vy*y+v0
      if (u<0 || u>1 || v<0 || v>1) continue
      const z = m[6]*x+m[7]*y+m[8]
      const sx = clamp((m[0]*x+m[1]*y+m[2])/z-0.5,0,w-1)
      const sy = clamp((m[3]*x+m[4]*y+m[5])/z-0.5,0,h-1)
      const left = Math.floor(sx), top = Math.floor(sy), dx = sx-left, dy = sy-top
      const p = (top*w+left)*4, right = left+1<w ? 4 : 0, down = top+1<h ? w*4 : 0
      for (let t=0;t<3;t++) {
        const a = p+t, b = a+down
        pixels[(j*outW+i)*4+t] = (src[a]*(1-dx)+src[a+right]*dx)*(1-dy)
          +(src[b]*(1-dx)+src[b+right]*dx)*dy
      }
    }
  }
  return pixels
}

export function luminance(pixels: Uint8ClampedArray) {
  const gray = new Uint8ClampedArray(pixels.length/4)
  for (let i=0;i<gray.length;i++) gray[i] = (77*pixels[4*i]+150*pixels[4*i+1]+29*pixels[4*i+2])/256
  return gray
}

// Integral image keeps the cost of local thresholding independent of window size.
function means(gray: Uint8ClampedArray,w: number,h: number,r: number) {
  const stride = w+1, sums = new Uint32Array((h+1)*stride)
  for (let y=0;y<h;y++) {
    let sum = 0
    for (let x=0;x<w;x++) {
      sum += gray[y*w+x]
      sums[(y+1)*stride+x+1] = sums[y*stride+x+1]+sum
    }
  }
  const out = new Uint8ClampedArray(w*h)
  for (let y=0;y<h;y++) {
    const y0 = Math.max(0,y-r), y1 = Math.min(h,y+r+1)
    for (let x=0;x<w;x++) {
      const a = Math.max(0,x-r), b = Math.min(w,x+r+1)
      out[y*w+x] = (sums[y1*stride+b]-sums[y1*stride+a]-sums[y0*stride+b]+sums[y0*stride+a])/((b-a)*(y1-y0))
    }
  }
  return out
}

export function enhance(pixels: Uint8ClampedArray,w: number,h: number,s: Settings) {
  const gray = luminance(pixels)
  const filtered = s.denoise ? means(gray,w,h,1) : gray
  for (let i=0;i<gray.length;i++) {
    const diff = filtered[i]-gray[i]
    // Reduce smoothing at strong transitions to preserve narrow strokes.
    gray[i] += diff*s.denoise/100/(1+Math.abs(diff)/22)
  }
  const blur = s.sharpen ? means(gray,w,h,1) : gray
  const level = new Uint8ClampedArray(gray.length)
  const factor = 2**(s.contrast/65)
  for (let i=0;i<gray.length;i++) {
    level[i] = (gray[i]+s.brightness-128+(gray[i]-blur[i])*s.sharpen/55)*factor+128
  }
  const local = s.binary ? means(level,w,h,Math.max(6,Math.round(Math.min(w,h)/55))) : null
  for (let i=0;i<gray.length;i++) {
    const p = i*4
    if (local || s.grayscale) {
      pixels[p] = pixels[p+1] = pixels[p+2] = local ? (level[i] < local[i]-s.threshold ? 0 : 255) : level[i]
    } else {
      const diff = level[i]-(77*pixels[p]+150*pixels[p+1]+29*pixels[p+2]+128 >> 8)
      for (let t=0;t<3;t++) pixels[p+t]+=diff
    }
  }
}

// Estimate a light sheet against its surroundings, rejecting weak or incomplete contours.
export function paper(gray: Uint8ClampedArray,w: number,h: number): Point[] | null {
  const hist = new Uint32Array(256)
  let total = 0
  for (const v of gray) { hist[v]++; total+=v }
  let count = 0, sum = 0, best = 0, cutoff = 0
  for (let i=0;i<255;i++) {
    count+=hist[i]; sum+=i*hist[i]
    if (!count || count===gray.length) continue
    const score = (sum*gray.length-total*count)**2/(count*(gray.length-count))
    if (score>best) { best=score; cutoff=i }
  }
  if (best < (gray.length*12)**2) return null
  const seen = new Uint8Array(gray.length), queue = new Int32Array(gray.length)
  let biggest = gray.length*0.14, corners: Point[] | null = null
  function visit(p: number, n: number) {
    if (!seen[p] && gray[p]>cutoff) { seen[p]=1; queue[n++]=p }
    return n
  }
  for (let i=0;i<gray.length;i++) {
    if (seen[i] || gray[i]<=cutoff) continue
    let n = visit(i,0), border = 0
    const extreme = [-Infinity,-Infinity,-Infinity,-Infinity], points: Point[] = []
    for (let j=0;j<n;j++) {
      const p=queue[j], x=p%w, y=Math.floor(p/w)
      if (!x || !y || x===w-1 || y===h-1) border++
      if(x) n=visit(p-1,n)
      if(x<w-1) n=visit(p+1,n)
      if(y) n=visit(p-w,n)
      if(y<h-1) n=visit(p+w,n)
      for(let t=0;t<4;t++) {
        const score = (t===1||t===2?x:-x)+(t>=2?y:-y)
        if(score>extreme[t]) { extreme[t]=score; points[t]={x:x/(w-1),y:y/(h-1)} }
      }
    }
    if(n<=biggest || border>(w+h)*0.3 || !validQuad(points)) continue
    const area = points.reduce((a,p,j) => a+p.x*points[(j+1)%4].y-p.y*points[(j+1)%4].x,0)*w*h/2
    if(n/area<0.55 || n/area>1.16) continue
    biggest=n
    corners=points
  }
  return corners
}

// Search for the correction angle that concentrates dark strokes in horizontal rows.
export function automatic(gray: Uint8ClampedArray,w: number,h: number) {
  const hist = new Uint32Array(256), local = means(gray,w,h,5)
  const xs:number[]=[], ys:number[]=[]
  for(let i=0;i<gray.length;i++) {
    hist[gray[i]]++
    if(gray[i]<local[i]-20 && xs.length<30000) { xs.push(i%w); ys.push(Math.floor(i/w)) }
  }
  const percentile = (q:number) => {
    let count=0
    for(let i=0;i<256;i++) if((count+=hist[i])>=gray.length*q) return i
    return 255
  }
  const high=percentile(.92), low=percentile(.025)
  const gain = clamp(205/Math.max(1,high-low),1,2.5)
  let tilt=0, best=0, baseline=0
  const bins=new Uint32Array(h+w*2+2)
  if(xs.length>80) for(let step=-48;step<=48;step++) {
    bins.fill(0)
    const slope=Math.tan(step*Math.PI/720)
    for(let j=0;j<xs.length;j++) bins[Math.round(ys[j]+xs[j]*slope)+w]++
    let score=0
    for(const n of bins) score+=n*n
    if(!step) baseline=score
    if(score>best) { best=score; tilt=step/4 }
  }
  return { brightness: Math.round(clamp((236-128)/gain+128-high,0,125)),
    contrast: Math.round(65*Math.log2(gain)), denoise: 22, sharpen: 35,
    tilt: best>baseline*1.12 ? tilt : 0 }
}

// OCR can read a sideways line after rotating its crop internally. Prefer
// horizontal lines when ranking page orientations for printed documents.
export function directionScore(page: Page) {
  return page.regions.reduce((sum,r) => {
    const x = r.points.map(p => p.x), y = r.points.map(p => p.y)
    const width = Math.max(...x)-Math.min(...x)
    const height = Math.max(...y)-Math.min(...y)
    const weight = height > width*1.3 ? .12 : 1
    return sum+weight*Math.max(0,(r.confidence??0)-.5)*r.text.trim().length
  },0)
}
