// Prototype pieces share a silhouette between the board and its legend.
const ink='#213234'
export const svg=(w:number,h:number,body:string) =>
  'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w*2}" height="${h*2}" viewBox="0 0 ${w} ${h}"><g stroke="${ink}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round">${body}</g></svg>`)

function block(heavy:boolean) {
  const [body,light,shadow]=heavy?['#db5040','#ff8c62','#912e2d']:['#b4beba','#e8edda','#778b8a']
  return svg(136,34,`
    <path d="M2 8L9 2H125L134 8V29L130 32H6L2 28Z" fill="${body}"/>
    <path fill="${light}" stroke="none" d="M4 9l6-5h114l8 5H6v15H4Z"/>
    <path fill="${shadow}" stroke="none" d="M5 27H127V10l5-1v19l-3 2H7Z"/>
    <path d="M12 12h24m4 0h5" stroke="${light}" stroke-width="2"/>
    <path d="M20 24h8m77-8h8m3 0h2" stroke="${shadow}" stroke-width="2"/>
    ${heavy?`<path d="M16 4v25m104-25v25" stroke="#752e26" stroke-width="5"/>
      <path d="M68 3L85 17L68 31L51 17Z" fill="#ffe1a1"/><path d="M60 17l8-7 8 7-8 7Z" fill="#bc372c" stroke="none"/>`:
      '<path d="M92 3l-5 6 3 3-4 6m-30 13 5-6" fill="none" stroke="#56696a" stroke-width="1.8"/>'}`)
}

export const pieces={
  stone:block(false), heavy:block(true),
  bomb:svg(136,34,`
    <path d="M2 9L9 2H126L134 9V26L128 32H8L2 26Z" fill="#253952" stroke="#181f30"/>
    <path d="M5 9l5-5h115l6 5Z" fill="#556d86" stroke="none"/>
    <path d="M5 25h126l-5 5H10Z" fill="#101e31" stroke="none"/>
    <path d="M7 17h38M92 17h37" stroke="#101e31" stroke-width="2"/>
    ${[19,108].map(x=>`<g transform="translate(${x} 0)">
      <rect y="2" width="9" height="30" rx="2" fill="#ce7935" stroke="#48291d" stroke-width="1.5"/>
      <path d="M2 6h5M2 18h5" stroke="#ffcd79" stroke-width="2"/>
      <circle cx="4.5" cy="25" r="1.5" fill="#763916" stroke="none"/>
    </g>`).join('')}
    <path d="M65 11Q68 3 73 9T83 12" stroke="#ffe6a8" fill="none" stroke-width="2.5"/>
    <circle cx="61" cy="19" r="10" fill="#101827" stroke="#ffe7a4" stroke-width="2.5"/>
    <path d="M56 18q1-4 5-4" fill="none" stroke="#fff5d4" stroke-width="2"/>
    <path d="M84 2l2 7 8-4-4 7 8 3-9 1 3 8-7-6-4 5v-7l-7 1 6-5-5-6 7 3Z" fill="#ffbd27" stroke="#ed6623" stroke-width="1.5"/>
    <circle cx="85" cy="13" r="3.5" fill="#fff8d1" stroke="none"/>`),
  skull:svg(100,100,`
    <path fill="#b73e33" d="M62 54q17-3 31 6l-12 2 5 9q-16-11-27-8Z"/>
    <path fill="#fbf2ce" d="M44 72L32 86q-11-1-10 9h18l13-15 10 5-6 9h18l1-11-15-13Z"/>
    <path fill="#52696c" d="M39 55h22l6 22-34 1Z"/>
    <path fill="#fff1c6" d="M44 60l-3 11m10-11v11m7-11 2 11M28 71l14-9"/>
    <path fill="#eb5539" d="M34 51l33-2 2 8q-25 9-36 2Z"/>
    <path fill="#fff6d9" d="M26 17q17-13 37-3 20 9 9 32l-11 5-4 6H33l-1-9Q12 44 26 17Z"/>
    <path fill="#253537" d="M28 34l12 4q-1 10-10 6-4-4-2-10m34-1-14 5q3 11 12 5 4-5 2-10Z"/>
    <path d="M45 44l-2 3h3ZM39 56v-4m9 4v-4" fill="none" stroke-width="2"/>
    <path fill="#6c8383" d="M20 31Q19 4 51 5q27 2 27 26Z"/>
    <path fill="#a6b4ac" d="M38 27Q37 9 49 5q-3 9-1 22Z"/>
    <rect x="16" y="26" width="65" height="6" rx="3" fill="#a6b4ac"/>
    <path fill="#ccd8cc" d="M20 68L3 44l1-12 10 7 12 26Z"/>
    <path d="M14 70l17-9M22 66l7 13" stroke-width="5"/>
    <circle cx="26" cy="72" r="5" fill="#fff4cb"/>
    <path fill="#975538" d="M55 64l16-6 15 6q2 19-15 25-18-6-16-25Z"/>
    <path stroke="#ffd47c" stroke-width="3" fill="none" d="M71 67v12m-6-7h12"/>
  `),
  ram:svg(136,100,`
    <path fill="#604333" d="M32 30h72l11 53H21Z"/>
    ${[18,100].map(x=>`<g transform="translate(${x} 0)">
      <rect y="51" width="18" height="45" rx="6" fill="#864d30"/>
      <path d="M2 65H16M2 82H16" stroke="#db9453"/>
      <path d="M7 77l6-47h12l-5 47Z" fill="#cb8146" transform="translate(${x===18?0:18} 0) scale(${x===18?1:-1} 1)"/>
    </g>`).join('')}
    <path d="M15 74h106v12H15Z" fill="#d99950"/>
    <path fill="#cb5338" d="M12 36L42 6h52l30 30Z"/>
    <path fill="#ff9560" d="M21 32L43 9h50l10 10H46Z" stroke="none"/>
    <path d="M12 36h112" stroke-width="5"/>
    <path fill="#c77c3c" d="M54 36H82l8 36H46Z"/>
    <path d="M53 44h30m-32 8h34" stroke="#814427"/>
    <path fill="#79908b" d="M57 53h22l12 13v18L78 96H58L45 84V66Z"/>
    <path fill="#eff0d7" d="M60 58h18l-6 6H62l-11 10v-7Z" stroke="none"/>
    <path d="M60 71H76L68 85Z" fill="#405452"/>`),
  flag:svg(70,70,'<path d="M9 68V4" stroke-width="5"/><path fill="#e74e37" d="M10 7Q28-1 65 14L51 23l10 15Q30 25 10 35Z"/><path d="M20 14l14 2" stroke="#ffa065"/>')
}

// The bitmap, hit tests, previews and projectiles share these screen coordinates.
export function boardLayout(w:number,h:number,bw:number,bh:number) {
  const pitch=w*.276
  const floor=h*.916
  const crest=floor-bh*4
  const start=h*.052
  const depth=(crest-18-start)/2
  return {w,h,bw,bh,floor,crest,pitch,start,depth,
    lane:(i:number)=>w/2+(i-1)*pitch,
    rank:(front:boolean)=>start+depth*(front?1.5:.5)}
}
type Layout = ReturnType<typeof boardLayout>

function plaque(x:number,y:number,label:string,font:number,color:string) {
  const width=font*label.length+14
  return `<g transform="translate(${x} ${y})">
    <rect x="${-width/2}" y="${-font*.81}" width="${width}" height="${font*1.62}" rx="7" fill="${color}" stroke="#ffefc4" stroke-width="2"/>
    <text text-anchor="middle" y="${font*.35}" fill="#fff3d4" stroke="none" font-family="Microsoft YaHei, sans-serif" font-size="${font}" font-weight="bold">${label}</text>
  </g>`
}

// Expose the archway as removable courses drop. Towers and trim remain
// behind all interactive faces, including their selection outlines.
function fortress({w,h,bw,bh,lane,pitch,crest,floor}:Layout){
  const rise=bh*4, pier=pitch-bw, left=lane(0)-pitch/2
  const tower=(x:number)=>`<g transform="translate(${x-pier/2} 0)">
    <path d="M0-4h${pier}V${rise+7}H0Z" fill="url(#stonework)"/>
    <path d="M4 0V${rise+4}" stroke="#c6d0bf" opacity=".65"/>
    <path d="M${pier-4} 0V${rise+4}" stroke="#415859" stroke-width="5" opacity=".65"/>
    <g transform="translate(${pier/2} 0)">
      <path d="M-4 31v-14a4 4 0 0 1 8 0v14Z" fill="#273b3c"/>
      <path d="M-4 ${rise-21}v-14a4 4 0 0 1 8 0v14Z" fill="#273b3c"/>
      <path d="M-11 51h22v51L0 114l-11-12Z" fill="#b94032"/>
      <path d="M0 70l7 9-7 9-7-9Z" fill="#ffd676" stroke="none"/>
    </g>
    <path d="M-4-22h${pier/3}v8h${pier/3+8}v-8h${pier/3}V-4l-5 6H1l-5-6Z" fill="#a9b6b1"/>
    <path d="M-1-5h${pier+2}" stroke="#52696a"/>
    <path d="M0 ${rise-8}h${pier}l4 6v11H-4V${rise-2}Z" fill="#899c99"/>
  </g>`
  return `<g transform="translate(0 ${crest})" stroke="#344849" stroke-width="2.5">
    <defs>
      <pattern id="stonework" width="41" height="38" patternUnits="userSpaceOnUse">
        <rect width="41" height="38" fill="#889d9b" stroke="none"/>
        <path d="M0 1h41M0 20h41M9 1v19m20 0v19" stroke="#596f70" stroke-width="2"/>
      </pattern>
    </defs>
    <rect x="${left}" y="-7" width="${3*pitch}" height="${rise+16}" fill="url(#stonework)"/>
    <rect x="0" y="${rise}" width="${w}" height="${h-floor}" fill="#647879"/>
    <path d="M0 ${rise+6}h${w}" stroke="#a6b5ae" stroke-width="5"/>
    ${['左路','中路','右路'].map((label,i)=>`<g transform="translate(${lane(i)-bw/2} 0)">
      <rect width="${bw}" height="${rise}" fill="#4d6565"/>
      <path d="M8 ${rise}V46Q8 7 ${bw/2} 7T${bw-8} 46V${rise}Z" fill="#243739"/>
      <path d="M0 ${rise}l24 -35h${bw-48}l24 35Z" fill="#956846"/>
      <path d="M0 ${rise}l13 -18h${bw-26}l13 18Z" fill="#d3a56c" stroke="none"/>
      <path d="M0 -2v-13${`h${bw/11}v6h${bw/11}v-6`.repeat(5)}h${bw/11}v13Z" fill="#aab9b3"/>
      <path d="M-3 -3h${bw+6}" stroke="#c2cabc"/>
      ${plaque(bw/2,rise+(h-floor)/2+1,label,w<700?22:19,'#274846')}
    </g>`).join('')}
    ${[0,1,2,3].map(i=>tower(left+i*pitch)).join('')}
  </g>`
}

export function field(layout:Layout) {
  const {w,h,lane,pitch,start,depth,crest,rank}=layout
  const left=lane(0)-pitch/2
  let seed=34
  const rnd=()=> (seed=seed*48271%2147483647)/2147483647
  const trees=(x:number,y:number,size:number)=>`<g transform="translate(${x} ${y}) scale(${size})" fill="#799357" stroke="#455e46" stroke-width="2"><path d="M0 0v-20"/><path d="M-13-8l8-14h-6l11-24 11 24H6l8 14Z"/></g>`
  return svg(w,h,`
    <defs>
      <linearGradient id="ground" x1="0" y1="0" x2="0" y2="1">
        <stop stop-color="#e5cd9c"/><stop offset=".46" stop-color="#ffedbf"/><stop offset="1" stop-color="#eab780"/>
      </linearGradient>
    </defs>
    <g stroke="none">
      <rect width="${w}" height="${h}" fill="#acbb79"/>
      <rect x="${left}" y="0" width="${3*pitch}" height="${crest}" fill="url(#ground)"/>
      <rect x="${left}" width="${3*pitch}" height="${start+depth}" fill="#76968f" opacity=".2"/>
      <rect x="${left}" y="${start+depth}" width="${3*pitch}" height="${depth+18}" fill="#eb704a" opacity=".15"/>
      ${Array.from({length:225},()=>`<ellipse cx="${rnd()*w}" cy="${rnd()*crest}" rx="${1+rnd()*6}" ry="${.8+rnd()*1.7}" fill="${rnd()<.55?'#bf935c':'#fffada'}" opacity=".36"/>`).join('')}
      ${Array.from({length:48},()=>`<path transform="translate(${rnd()*w} ${rnd()*crest})" d="M-5-4l5 4 2-7m-2 7 7-4" stroke="#8b994f" opacity=".5" stroke-width="2" fill="none"/>`).join('')}
      ${[0,1,2,3].map(i=>`<path d="M${left+pitch*i} 0v${crest}" stroke="${i===0||i===3?'#8d9f5d':'#ae986f'}" stroke-width="${i===0||i===3?7:2}" stroke-dasharray="${i===0||i===3?'none':'8 8'}"/>`).join('')}
      <path d="M${left} ${start+depth}h${pitch*3}" stroke="#b78754" stroke-dasharray="9 7" stroke-width="2"/>
      ${[0,1,2].map(i=>`<path d="M${lane(i)-12} ${start+depth-9}l12 8 12-8m-24 12 12 8 12-8" fill="none" stroke="#926442" stroke-width="5" opacity=".42"/>`).join('')}
      ${Array.from({length:30},(_,i)=>trees(i%2?rnd()*left:w-rnd()*left,30+rnd()*h,.65+rnd()*.82)).join('')}
      ${Array.from({length:32},(_,i)=>trees(i*w/31,14+rnd()*10,.6+rnd()*.4)).join('')}
      ${plaque(left*.51,rank(false),'后排',w<700?19:18,'#416365')}
      ${plaque(left*.51,rank(true),'前排',w<700?19:18,'#983e25')}
    </g>
    ${fortress(layout)}`)
}
