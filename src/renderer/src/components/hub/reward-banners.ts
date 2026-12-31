import type { PatchChallenge } from '../../../../shared/patch-challenges'

type Art = PatchChallenge['art']
const colors: Record<Art,string[]> = {
  donor:['#230d2a','#bc214d','#ffa656','#ffe598'],
  sun:['#33214c','#fb6966','#ffd489','#ffe896'],
  mountain:['#0b273b','#3c88a5','#bcffe4','#cafbe9'],
  peaks:['#122537','#3b6974','#ff8760','#ffc97f'],
  compass:['#082834','#138d8e','#8cdcbd','#fff2ab'],
  whale:['#0b1542','#106cb9','#43f4eb','#b6fffa'],
  moon:['#160d3b','#7438a2','#df74e0','#eed5ff'],
  kite:['#3442a7','#ee80ae','#ffd29b','#fff5ab'],
  wave:['#09245c','#0272ac','#24e6e2','#f1f8d7'],
  crown:['#151341','#563373','#db7728','#ffed97'],
  bolt:['#03162b','#006364','#54ee94','#85ffbe'],
  flower:['#36093d','#d14879','#ffb17a','#ffdfca'],
  flag:['#190e4c','#95357d','#ff5e39','#ffeba3'],
  house:['#142149','#744488','#ff9368','#ffda7c'],
  gem:['#0d0931','#332596','#7b50ec','#63ffef'],
  fire:['#280f26','#961536','#ff9244','#ffd477'],
  planet:['#0a1a39','#293d9e','#b46ce2','#9cfaff']
}
function scene(art:Art) {
  const [ink,mid,light,trim]=colors[art]
  const dark='#080c22'
  const repeat=(n:number,fn:(i:number)=>string)=>Array.from({length:n},(_,i)=>fn(i)).join('')
  const path=(d:string,c=dark,o=1)=>`<path fill="${c}" opacity="${o}" d="${d}"/>`
  const line=(d:string,c=trim,w=1,o=1)=>`<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" opacity="${o}" stroke-linejoin="round" stroke-linecap="round"/>`
  const circle=(x:number,y:number,r:number,c=trim,o=1)=>`<circle cx="${x}" cy="${y}" r="${r}" fill="${c}" opacity="${o}"/>`
  const at=(x:number,y:number,s:number,body:string,angle=0)=>`<g transform="translate(${x} ${y}) rotate(${angle}) scale(${s})">${body}</g>`
  const star='M0-9 2-2 8 0 2 2 0 9-2 2-8 0-2-2Z'
  const sky=repeat(69,i=>circle((i*149)%473,5+(i*29)%80,i%8===0?1.6:.8,'white',.24+i%6*.1))
  const sparkle=repeat(8,i=>at(63+(i*127)%405,11+i*37%66,i%2?.54:.9,path(star,'#fffada')))
  const hills=path('M0 55L116 30 157 47 275 36 340 66 422 39 480 48V96H0Z',mid,.7)+
    path('M0 71L170 64 243 48 337 71 407 62 480 45V96H0Z',ink,.8)
  const woods=repeat(64,i=>at(2+i*8,97-(i*11%9),.43+(i*9%13)*.045,path('M-3 0V-8H-16L-8-20H-13L-5-31H-9L0-54 9-31H5L13-20H8L16-8H3V0Z',dark)))
  const rays=repeat(34,i=>at(385,48,1,path('M-1 0L-6-127H6Z',trim,.16),i*360/34))
  const water=path('M0 59H480V96H0Z',ink,.84)+repeat(38,i=>line(`M${223+i*71%246} ${61+i*7%34}h${4+i%5*7}`,trim,i%3+1,.35))
  const peak=(x:number,y:number,s:number)=>at(x,y,s,path('M-95 87-31 34-23 32 0 0 38 38 48 36 100 87Z',ink)+path('M0 0-3 33 12 41 28 85 100 87 48 36 38 38Z',mid)+path('M-33 36-22 31 0 0 36 37 17 26 19 34 3 19-4 34-7 24Z','#e7ffff'))
  const crescent=circle(390,40,30)+circle(401,30,27,ink)
  const crack=at(382,48,.21,line('M-80-178-32-80-84-42 12 50-42 88 64 178',trim,64,.18)+line('M-80-178-32-80-84-42 12 50-42 88 64 178',trim,26))
  const streaks=repeat(12,i=>line(`M${160+i*23} 100l75-108`,trim,i%5+1,.16))
  const embers=repeat(42,i=>at(235+(i*47)%251,(i*17)%90,.3+i%3*.2,path('M0-7 3 0 0 7-3 0Z',trim,.78),30))
  const city=repeat(26,i=>at(i*20,98,1,path(`M0 0V-${17+(i*17)%55}H18V0Z`,ink)+repeat(3,j=>path(`M${3+j*5} -${7+(i*3+j*5)%14}v-4h2v4Z`,trim,.7))))
  const facet=(x:number,y:number,s:number,angle=0)=>at(x,y,s,path('M0-42 26-9 15 27 0 42-19 20-25-10Z',mid)+path('M0-42-5-5 26-9Z',trim)+path('M-5-5 26-9 0 42Z',light)+path('M-25-10 0-42-5-5Z','#fff',.86)+path('M-25-10-5-5 0 42-19 20Z',ink,.72),angle)
  const illustration:Record<Art,()=>string>={
    donor:()=>rays+embers+repeat(2,i=>`<g transform="translate(385 47) scale(${i?-1:1} 1)">`+
      path('M20-12 Q60-8 93-39 Q84-12 55-4L84-11Q68 7 47 7L69 5Q52 21 24 22Z','#ffbf5d')+
      path('M24-7 Q65-13 90-36 Q70-11 38-3L72-8 36 7 58 7 19 20Z','#fff4ba')+
      line('M34-9Q68-15 93-39M35 2 81-11M30 13 61 6','#fffde3',2)+'</g>')+
      at(385,48,1,path('M0-25-14-36H-30L-43-23V-5L0 39 43-5V-23L30-36H14Z',trim)+path('M0-19-15-31H-28L-38-20V-6L0 33 38-6V-20L28-31H15Z','#fe3267')+
        path('M-38-6-13-10 0 33ZM0-19 20-9 38-20 27-31Z','#ff8a84')+
        path('M-14-10H20L0 33ZM20-9 38-6 38-20Z','#ad0747')+path('M-33-19-25-27H-15L-24-19Z','#fff')+
        line('M-8-16 0-5-6 0 5 10 0 15 10 21','#fffcd7',3.3))+sparkle,
    sun:()=>rays+circle(380,49,32,'#fff4be')+hills+water+path('M330 59H412L375 96H348Z',light,.3)+line('M286 23q8-2 11 4q6-8 13-7M304 35q4-2 8 2q4-5 8-4',ink,2),
    mountain:()=>sky+circle(431,34,23)+peak(312,27,.88)+peak(459,20,1)+peak(376,6,1.3)+woods,
    peaks:()=>circle(383,58,51)+peak(308,22,1)+peak(443,16,1)+peak(372,5,1.1)+path('M239 88L353 65 395 93 480 74V96H219Z'),
    compass:()=>repeat(8,i=>line(`M40 ${i*11} Q289 ${50-i*15} 363 44 T489 ${i*13}`,trim,1,.32))+
      at(384,48,1,circle(0,0,43,ink)+circle(0,0,41,trim)+circle(0,0,39,mid)+repeat(24,i=>at(0,0,1,path('M-1-38H1V-33H-1Z',trim),i*15))+
      repeat(4,i=>at(0,0,1,path('M0-34 7-7 0 0-7-7Z',i===0?'#ff7757':trim)+path('M0-34 7-7 0 0Z',ink,.7),i*90))+circle(0,0,5,'white'),25),
    whale:()=>streaks+sky+path('M241 87Q279 48 324 52T480 25V96H206Z',mid,.61)+path('M303 51Q310 14 378 39Q425 60 433 29Q413 27 407 7Q428 5 437 19Q449 6 473 11Q462 29 444 31Q427 93 342 77Q311 73 303 51Z')+
      path('M304 56Q343 79 396 67Q337 94 304 56Z',trim)+path('M370 53Q361 84 393 89Q389 69 383 56Z')+circle(327,47,3,'white')+line('M343 28q-6-20-20-20M347 27q1-17 11-21',trim,2),
    moon:()=>sky+crescent+sparkle+hills+woods,
    kite:()=>path('M0 67Q114 36 250 62T480 37V96H0Z','#fff9ed',.42)+line('M228 96C420 60 281 50 379 42','#fff',2)+
      at(391,39,1,path('M-27 0 0-30 30 0 0 41Z',trim)+path('M0-30V41L-27 0Z','#fe5773')+path('M0 0 0 41 30 0Z','#ef9755'),28)+hills,
    wave:()=>circle(401,34,22)+repeat(3,i=>at(275+i*53,58+i*12,1,path('M-150 34Q8 23 36-17Q80-75 126-22Q82-41 82-2Q86 26 147-1V40H-150Z',[mid,ink,dark][i])+line('M5 5Q70-78 126-22Q84-36 81-5','#ccfbff',4))),
    crown:()=>sky+rays+at(384,48,1,path('M-53-24-22-9 0-39 22-9 53-24 39 28H-39Z','#ffb83c')+path('M-53-24-29 17-22-9 0 17 22-9 29 17 53-24 36 30H-36Z','#c9652f')+path('M-41 18H41V29H-41Z',trim)+path('M0-22 12-4 0 13-12-4Z','#fff3ae')+circle(-53,-24,5)+circle(53,-24,5)+circle(0,-38,5))+sparkle,
    bolt:()=>city+streaks+line('M0 67H257L275 34 301 75 318 51H356M410 50H480',trim,2)+circle(382,48,43,dark)+circle(382,48,39,'#0e382c')+crack+sparkle,
    flower:()=>path('M480 5Q425 16 398 50L273 86 413 57 454 22 480 14ZM425 36 362 7 402 36Z',ink)+repeat(19,i=>at(309+i*37%177,10+i*41%83,.42+i%5*.17,repeat(5,j=>at(0,0,1,path('M0 0Q-16-18-3-21L0-18 4-21Q15-16 0 0Z',i%3?trim:light),j*72))+circle(0,0,3,'#da3566'),i*23)),
    flag:()=>streaks+city+path('M244 96 367 54 407 54 463 96Z',dark)+line('M369 97 387 54',trim,3)+line('M372 69 388 9','#fff',4)+repeat(18,i=>at(388+i%6*13-Math.floor(i/6)*3,9+Math.floor(i/6)*12+Math.sin(i%6)*3,1,path('M0 0H14L11 13H-3Z',(i+Math.floor(i/6))%2?'#fff':dark))),
    house:()=>sky+circle(444,21,14)+hills+woods+path('M302 84 306 46 348 22 417 34 437 57V87Z','#582137')+
      path('M289 53 347 12 418 21 456 61 357 55 346 28 309 54Z',dark)+line('M289 53 347 12 418 21 456 61',trim,4)+repeat(5,i=>path(`M${312+i*25} 61h14v16h-14Z`,i%2?light:trim)),
    gem:()=>sky+facet(306,63,.7,-38)+facet(435,60,.93,34)+facet(377,46,1.08,-7)+facet(345,79,.62,25)+facet(415,85,.5,-6)+sparkle,
    fire:()=>embers+woods+repeat(7,i=>at(309+i*25,96,.68+(i%4)*.21,path('M-29 0Q-36-14-15-53L-10-31Q5-48 0-74Q35-29 25 0Z',i%2?'#ee412b':'#ff751c')+path('M-12 0Q-17-24 1-41L12 0Z',trim)))+embers,
    planet:()=>sky+circle(381,47,41,mid)+circle(391,40,36,light)+circle(400,42,30,ink)+at(382,48,1,line('M-43-9C-146-8-44 20 61 7Q117 0 40-9',trim,5),-18)+at(398,42,.61,crack.replace('translate(382 48)','translate(0 0)'))+sparkle
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="96" viewBox="0 0 480 96"><defs>
    <linearGradient id="sky" x2="0" y2="1"><stop stop-color="${ink}"/><stop offset=".6" stop-color="${mid}"/><stop offset="1" stop-color="${light}"/></linearGradient>
    <linearGradient id="shade"><stop stop-color="${ink}" stop-opacity=".82"/><stop offset=".36" stop-color="#070b19" stop-opacity=".81"/><stop offset=".75" stop-color="${ink}" stop-opacity="0"/></linearGradient>
    <pattern id="weave" width="4" height="4" patternUnits="userSpaceOnUse"><path d="M0 1 1 0M0 4 4 0M3 4 4 3" stroke="#fff" opacity=".08"/></pattern></defs>
    <rect width="480" height="96" fill="url(#sky)"/>${illustration[art]()}
    <rect width="480" height="96" fill="url(#shade)"/><rect width="480" height="96" fill="url(#weave)"/>
    <rect x="2" y="2" width="476" height="92" rx="14" fill="none" stroke="${trim}" stroke-width="3"/><rect x="7" y="7" width="466" height="82" rx="10" stroke="${trim}" fill="none" stroke-width="1.5" opacity=".72" stroke-dasharray="6 4"/></svg>`
}
const sources = new Map<Art,string>()
export function banner(art:Art) {
  let src=sources.get(art)
  if(!src) {
    src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(scene(art))
    sources.set(art,src)
  }
  return src
}
