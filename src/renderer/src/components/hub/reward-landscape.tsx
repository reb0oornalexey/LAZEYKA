import React from 'react'

export const landscapes = [
  {id:'aurora',label:'Сияние',sky:'#062f45',horizon:'#47dbc1',ink:'#041421',sun:'#d5fff5'},
  {id:'sunset',label:'Закат',sky:'#612652',horizon:'#ff8960',ink:'#160e24',sun:'#ffefac'},
  {id:'space',label:'Орбита',sky:'#332376',horizon:'#9984fb',ink:'#0b0925',sun:'#edd5ff'},
  {id:'ice',label:'Ледники',sky:'#164484',horizon:'#82cbff',ink:'#071627',sun:'#ebffff'}
]
export type Landscape = typeof landscapes[number]

// The same scene is used on the card, in its picker and on exported keepsakes.
export function LandscapeArt({theme}:{theme:Landscape}) {
  const id = 'scene'+React.useId().replace(/[^a-zA-Z0-9]/g,'')
  const url = (key:string)=>'url(#'+id+key+')'
  const {sky,horizon,ink,sun} = theme
  const space=theme.id==='space'
  const glow=theme.id==='aurora'
  const sunset=theme.id==='sunset'
  return <svg viewBox="0 0 920 320" aria-hidden="true" preserveAspectRatio="xMaxYMid slice" xmlns="http://www.w3.org/2000/svg" className="lz-art">
    <defs>
      <linearGradient id={id+'sky'} x2="0" y2="1">
        <stop stopColor={ink}/><stop offset=".34" stopColor={sky}/><stop offset=".68" stopColor={horizon}/><stop offset="1" stopColor={ink}/>
      </linearGradient>
      <linearGradient id={id+'veil'}>
        <stop stopColor={ink}/><stop offset=".38" stopColor={ink} stopOpacity=".84"/><stop offset=".74" stopColor={ink} stopOpacity=".06"/>
      </linearGradient>
      <linearGradient id={id+'band'} x2=".12" y2="1">
        <stop stopColor={horizon} stopOpacity="0"/><stop offset=".77" stopColor={horizon} stopOpacity=".31"/><stop offset="1" stopColor={sun} stopOpacity=".68"/>
      </linearGradient>
      <radialGradient id={id+'halo'}>
        <stop stopColor={sun} stopOpacity=".88"/><stop offset=".34" stopColor={horizon} stopOpacity=".55"/><stop offset="1" stopColor={horizon} stopOpacity="0"/>
      </radialGradient>
      <linearGradient id={id+'planet'} x2=".75" y2=".85">
        <stop stopColor={sun}/><stop offset="1" stopColor={space?sky:horizon}/>
      </linearGradient>
      <path id={id+'pine'} d="M0 0 -3 13 -1 12 -6 22 -2 20 -8 30 -1 28 -1 35 1 35 1 28 8 30 3 21 6 22 2 12 3 13Z"/>
    </defs>
    <path d="M0 0H920V320H0Z" fill={url('sky')}/>
    {Array.from({length:84},(_,i)=><circle key={i} cx={(i*139)%920} cy={(i*97+i*i)%164} r={i%13===1?1.35:.65} opacity={.3+(i%5)*.12} fill={sun}/>)}
    <circle cx="732" cy="114" r="220" fill={url('halo')}/>
    {glow && <g fill={url('band')}>
      <path d="M200 -98 L880 -135 Q792 27 625 64 T285 145Z"/>
      <path d="M330 -125 H956 Q756 42 596 97 T360 163Z" opacity=".53"/>
    </g>}
    <g transform={sunset?'translate(0 26)':''}>
      <circle cx="732" cy="114" r={space?68:sunset?60:41} fill={url('planet')}/>
      {space && <ellipse cx="732" cy="117" rx="131" ry="19" transform="rotate(-21 732 117)" fill="none" stroke={sun} strokeWidth="5" opacity=".58"/>}
      {!space && !sunset && <path d="M620 116l8 -4 5 2 6 -8 M598 96l6 -3 4 2 5 -5 M666 82l6 -1 4 2 5 -5" fill="none" stroke={ink} strokeWidth="2"/>}
    </g>
    <path d="M0 250 368 106 438 129 487 79 509 108 532 120 565 164 614 132 645 161 673 140 732 198 784 134 807 153 912 80 920 91V320H0Z" fill={sky} opacity=".68"/>
    <path d="M248 260 400 158 463 177 553 103 580 135 593 141 621 171 651 187 699 224 735 213 815 118 866 169 920 126V320H248Z" fill={sky}/>
    <path d="M553 103 580 135 593 141 621 171 651 187 699 224 618 190 589 160 597 183 571 147 559 142 563 156 543 129 521 146Z M815 118 792 161 798 153 781 187 811 161 816 145 836 156Z" fill={horizon} opacity=".72"/>
    <path d="M0 247 240 195 405 112 442 153 467 146 556 209 580 198 638 232 758 238 877 151 920 160V320H0Z" fill={ink} opacity=".76"/>
    <path d="M510 235H871L910 320H436Z" fill={url('sky')} opacity=".8"/>
    {Array.from({length:17},(_,i)=><path key={i} d={'M'+(685+(i*19)%43)+' '+(236+i*3)+'h'+(12+(i*23)%74)} stroke={sun} strokeWidth="1.25" opacity=".47"/>)}
    <path d="M0 182 452 204 653 250 555 267 760 320H0Z M920 174 768 239 840 251 702 289 640 320H920Z" fill={ink}/>
    {!space && Array.from({length:65},(_,i)=>{
      const x=356+(i*73)%575, k=Math.abs(x-708)
      if(k<94) return null
      const scale=.43+(i%8)*.1+(x>856?1.6:0)
      return <use key={i} href={'#'+id+'pine'} transform={'translate('+x+' '+(280-k*.24-29*scale)+') scale('+scale+')'} fill={ink}/>
    })}
    <path d="M0 0H920V320H0Z" fill={url('veil')}/>
  </svg>
}
