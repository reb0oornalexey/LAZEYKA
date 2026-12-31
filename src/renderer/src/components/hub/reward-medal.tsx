import React from 'react'
import type { Achievement } from '../../../../shared/achievements'

import type { EditionDraft } from '@renderer/utils/hub-donations-api'
type Artwork = EditionDraft['art']
type Series = Achievement['group'] | 'stamp' | 'special' | 'anniversary' | 'patron'
type Props = {
  group: Series
  grade?: number
  unit?: Achievement['unit']
  art?: Artwork
  target?: number
  size?: number
}
export function badgeArt(id: number|string,art?:Artwork): Props {
  if (typeof id==='string') return {group:'special',art}
  if (id === 0) return { group: 'patron' }
  if (id === -1) return { group: 'anniversary' }
  return { group: id < 0 ? 'special' : 'stamp', target: Math.abs(id) }
}

// Three enamel tones and a contrasting stone. Each SVG is self-contained for postcard export.
const colors = {
  app: ['#c5fcff', '#39cfff', '#2150cb', '#ffcf69'],
  zapret: ['#caffee', '#28e6a8', '#007581', '#fff495'],
  telegram: ['#f0fcff', '#50bbff', '#2154d1', '#b7ffee'],
  incy: ['#eedbff', '#b276ff', '#5633c9', '#62faff'],
  exitlag: ['#fff3c7', '#ff9c35', '#dd3d35', '#fffca4'],
  lan: ['#bbffff', '#23d5de', '#2365a8', '#aaff97'],
  pair: ['#ffedfd', '#fc70c6', '#a32794', '#7dfaff'],
  trio: ['#fffaa3', '#b2f552', '#098f63', '#8efffb'],
  early: ['#fffacd', '#ffd052', '#b34b17', '#ff516f'],
  support: ['#fff1ef', '#ff729a', '#c21c56', '#ffdc80'],
  patron: ['#ffe5f0', '#ff5484', '#b71656', '#ffe788'],
  collection: ['#fceaff', '#ce81ff', '#5b24bb', '#88edff'],
  stamp: ['#bbfff2', '#4ce2b2', '#156993', '#ffdf77'],
  special: ['#fbe5ff', '#c690ff', '#6b37bb', '#ffcb63'],
  anniversary: ['#fffaaf', '#ffbe3d', '#cb4b25', '#ff778e']
}
const metals = [
  '#d0e6ff',
  '#82fff0',
  '#ff9b72',
  '#94caff',
  '#b5fc69',
  '#52f5ff',
  '#c997ff',
  '#ff81ad',
  '#ffe572',
  '#ffaa43',
  '#fff28d'
]
const ink = '#101737'
const pale = '#fffbdc'
const spark = 'M0 -9 2 -2 8 0 2 2 0 9 -2 2 -8 0 -2 -2Z'
const heart = 'M40 68 13 43C-4 23 22 3 40 22 58 3 84 23 67 43Z'
const star = 'M40 5 50 27 75 30 56 48 61 73 40 61 19 73 24 48 5 30 30 27Z'
const crown = 'M12 30 28 40 40 20 52 40 68 30 60 59H20Z'
function Shine({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  return (
    <path
      transform={'translate(' + x + ' ' + y + ') scale(' + s + ')'}
      d={spark}
      fill="#fff"
      stroke="none"
    />
  )
}
function Mirror({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <g transform="translate(80 0) scale(-1 1)">{children}</g>
    </>
  )
}
function Rays({ count, length = 13 }: { count: number; length?: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <path
          key={i}
          transform={'rotate(' + (360 * i) / count + ' 40 40)'}
          d={'M40 2 49 ' + (2 + length) + ' 31 ' + (2 + length) + 'Z'}
        />
      ))}
    </>
  )
}
function Laurel() {
  return (
    <Mirror>
      <path d="M37 72Q7 67 10 34" fill="none" stroke="#ffd679" strokeWidth="3" />
      {[0, 1, 2, 3, 4].map((i) => (
        <path
          key={i}
          transform={'rotate(' + -i * 19 + ' 40 41)'}
          d="M11 40Q2 33 12 20Q20 32 11 40Z"
          strokeWidth="1.3"
        />
      ))}
    </Mirror>
  )
}

const editionColors = {
  comet:['#ffe6c1','#ff827f','#a12168'],
  summit:['#c3fff4','#42e5c7','#04568c'],
  orbit:['#f7ddff','#b895ff','#5b24ac'],
  beacon:['#fff8c7','#ffc35c','#c65626']
}
export function EditionMedal({art,size=58}:{art:Artwork;size?:number}) {
  const id=React.useId()
  const [light,mid,shade]=editionColors[art]
  const enamel='url(#'+id+')'
  const cut = art==='summit'?'M40 3 73 21V59L40 77 7 59V21Z':art==='beacon'?'M40 3 71 14V40Q71 62 40 77Q9 62 9 40V14Z':
    art==='comet'?'M40 3 52 12 67 13 68 28 77 40 68 52 67 67 52 68 40 77 28 68 13 67 12 52 3 40 12 28 13 13 28 12Z':'M40 4A36 36 0 1 1 39.9 4Z'
  return <svg viewBox="0 0 80 80" width={size} height={size} data-edition-art={art} aria-hidden="true">
    <defs><linearGradient id={id} x1="0" x2=".6" y1="0" y2="1">
      <stop stopColor={light}/><stop offset=".48" stopColor={mid}/><stop offset="1" stopColor={shade}/>
    </linearGradient></defs>
    <path d={cut} fill={enamel} stroke={light} strokeWidth="2"/>
    <path d={cut} transform="translate(6 6) scale(.85)" fill="#101931" stroke={shade} strokeWidth="2"/>
    <g fill={light}><circle cx="25" cy="24" r="1.7"/><circle cx="53" cy="55" r="1.5"/><path d="M51 15 53 20 58 22 53 24 51 29 49 24 44 22 49 20Z"/></g>
    {art==='comet' && <>
      <path d="M65 19 39 55 18 42Z" fill={enamel}/><path d="M50 24 21 41 25 43Z" fill="#fff"/>
      <circle cx="31" cy="47" r="13" fill={enamel} stroke={light} strokeWidth="2"/>
      <path d="M31 36 34 44 42 47 34 50 31 58 28 50 20 47 28 44Z" fill="white"/>
    </>}
    {art==='summit' && <>
      <path d="M13 54 28 34 34 42 44 23 67 54 40 66Z" fill={enamel}/>
      <path d="M44 23 56 39 47 35 44 42 41 35 35 40Z" fill="white"/>
      <path d="M44 42 40 66 66 54Z" fill={shade}/>
    </>}
    {art==='beacon' && <>
      <path d="M14 24 39 32 14 42ZM66 24 41 32 66 42Z" fill={mid}/>
      <path d="M29 57 35 34 45 34 51 57ZM31 27 40 18 49 27Z" fill={enamel}/>
      <path d="M33 44 47 38 49 46 31 53Z" fill={light}/><rect x="36" y="28" width="8" height="6" fill="white"/>
      <path d="M24 57Q31 54 38 58T56 57" fill="none" stroke={light} strokeWidth="3"/>
    </>}
    {art==='orbit' && <g transform="rotate(-27 40 40)">
      <ellipse cx="40" cy="40" rx="33" ry="9" stroke={mid} fill="none" strokeWidth="3"/>
      <circle cx="40" cy="40" r="18" fill={enamel}/>
      <path d="M7 40A33 9 0 0 0 73 40" fill="none" stroke="#fff" strokeWidth="3.5"/>
      <circle cx="25" cy="24" r="4" fill="white"/>
    </g>}
  </svg>
}

export function Medal({ group, grade = 0, unit, target = 0, size = 58, art }: Props) {
  const uid = React.useId()
  if (art) return <EditionMedal art={art} size={size}/>
  const starts = unit === 'starts'
  const small = size < 30
  const [light, mid, dark, gem] = colors[group]
  const jewel = 'url(#' + uid + 'a)'
  const trim = 'url(#' + uid + 'b)'
  const shade = 'url(#' + uid + 'c)'
  const gold = 'url(#' + uid + 'd)'
  const metal = metals[grade] ?? pale
  const gradient = (key: string, stops: string[]) => (
    <linearGradient id={uid + key} x1=".2" x2=".65" y1="0" y2="1">
      {stops.map((color, i) => (
        <stop key={i} offset={i / (stops.length - 1)} stopColor={color} />
      ))}
    </linearGradient>
  )

  // The service stays recognizable. The surrounding insignia grows with every milestone.
  function mount() {
    if (starts)
      return (
        <g fill={trim}>
          {grade === 0 && <path d="M24 32 40 77 56 32Z" fill={gem} />}
          {grade === 3 && (
            <Mirror>
              <path d="M36 17 10 38 6 67 35 48Z" />
              <path d="M28 52 15 71 32 65Z" fill={gem} />
            </Mirror>
          )}
          {grade === 6 && (
            <>
              <path
                d="M6 9 40 20 74 9 60 41 74 60 40 74 6 60 20 41Z"
                fill={shade}
                stroke={metal}
                strokeWidth="4"
              />
              <path d="M18 53 40 61 62 53 40 74Z" fill={gem} />
            </>
          )}
          {grade === 9 && (
            <Mirror>
              <path d="M35 21 1 4 14 42 2 34 17 61 40 76Z" fill={gold} />
              <path d="M9 15 31 30 27 48Z" fill={dark} />
              <Shine x={12} y={16} />
            </Mirror>
          )}
          <path d="M31 49 40 69 49 49Z" fill="white" stroke="none" />
        </g>
      )
    switch (grade) {
      case 0:
        return null
      case 1:
        return (
          <g fill={trim}>
            <path d="M3 44 31 7 18 42ZM2 60 41 16 21 60ZM16 73 54 32 40 66Z" />
            <Shine x={60} y={13} />
          </g>
        )
      case 2:
        return (
          <g fill={trim}>
            <path d="M11 39 40 54 69 39 61 65 40 76 19 65Z" />
            <path d="M18 53 40 66 62 53" fill="none" stroke={dark} strokeWidth="5" />
          </g>
        )
      case 3:
        return (
          <g fill={trim}>
            <Mirror>
              <path d="M18 35 6 75 22 67 30 77 40 45Z" />
              <path d="M24 50 17 66" fill="none" stroke={dark} strokeWidth="4" />
            </Mirror>
            <circle cx="40" cy="33" r="30" fill={shade} stroke={metal} strokeWidth="4" />
          </g>
        )
      case 4:
        return (
          <g fill={trim}>
            <Laurel />
            <Shine x={40} y={8} />
          </g>
        )
      case 5:
        return (
          <g fill={trim}>
            <path d="M41 1 77 40 41 79 3 40Z" />
            <path d="M40 11 67 40 40 69 13 40Z" fill={shade} />
            <Mirror>
              <path d="M1 22 12 27 5 34ZM1 58 12 53 5 46Z" />
            </Mirror>
          </g>
        )
      case 6:
        return (
          <g fill={trim}>
            <Mirror>
              <path d="M32 29 1 10Q4 50 34 58Z" />
              <path d="M29 40 3 29Q10 59 34 62Z" />
              <path d="M29 51 10 47Q19 67 36 66Z" />
            </Mirror>
          </g>
        )
      case 7:
        return (
          <g fill={trim}>
            <Rays count={8} length={24} />
            <circle cx="40" cy="40" r="25" fill={shade} stroke={metal} strokeWidth="3" />
          </g>
        )
      case 8:
        return (
          <g fill={gold}>
            <Laurel />
            <path d="M40 3 50 13 40 22 30 13Z" />
            <path d="M40 77 30 67 40 58 50 67Z" fill={gem} />
          </g>
        )
      case 9:
        return (
          <g fill={gold}>
            <Mirror>
              <path d="M26 64Q-1 60 5 29L15 37Q8 23 24 6L23 24 40 45 38 76Z" />
              <path d="M27 58Q14 54 12 43L27 48Z" fill={dark} />
            </Mirror>
            <Shine x={40} y={8} />
          </g>
        )
      default:
        return (
          <g fill={gold}>
            <Mirror>
              <path d="M26 30 1 18 9 40 3 37 15 56 10 55 38 76 36 48Z" />
              <path d="M9 29 28 40 28 49 14 40Z" fill={dark} stroke="none" />
            </Mirror>
            <path transform="translate(12 -11) scale(.7)" d={crown} />
            <path d="M40 8 44 15 40 20 36 15Z" fill={gem} stroke="none" />
            <Shine x={61} y={18} />
          </g>
        )
    }
  }

  function core() {
    switch (group) {
      case 'app':
        return (
          <>
            <circle cx="40" cy="40" r="25" fill={jewel} stroke={light} />
            <path
              d="M16 45Q44 57 56 21Q73 51 43 65Q23 67 16 45Z"
              fill={dark}
              opacity=".68"
              stroke="none"
            />
            <ellipse
              cx="40"
              cy="40"
              rx="38"
              ry="10"
              transform="rotate(-32 40 40)"
              fill="none"
              stroke={light}
              strokeWidth="5"
            />
            <circle cx="27" cy="29" r="5" fill="#fff" opacity=".8" stroke="none" />
            <Shine x={57} y={15} />
          </>
        )
      case 'zapret':
        return (
          <>
            <path
              d="M40 5 69 17 65 47Q60 63 40 75 20 63 15 47L11 17Z"
              fill={jewel}
              stroke={light}
            />
            <path d="M40 13 61 22 57 46 40 65 23 46 19 22Z" fill={shade} />
            <path d="M43 14 24 44H38L33 65 57 33H43L50 14Z" fill={gem} stroke="none" />
          </>
        )
      case 'telegram':
        return (
          <>
            <path d="M4 35 75 8 60 70 37 54 23 65 20 44Z" fill={jewel} stroke={light} />
            <path d="M20 44 66 16 32 49 23 65Z" fill={dark} stroke="none" />
            <path d="M5 35 75 8 20 44Z" fill="white" stroke="none" />
            <path d="M23 65 32 49 39 54Z" fill={gem} stroke="none" />
          </>
        )
      case 'incy':
        return (
          <>
            <path d="M40 4 69 27 40 76 11 27Z" fill={jewel} stroke={light} />
            <path d="M11 27H69L40 74Z" fill={dark} />
            <path d="M40 6 52 27 40 73 28 27Z" fill={jewel} stroke={light} strokeWidth="1.5" />
            <path d="M11 27 28 27 40 6M52 27 69 27 40 6" fill={gem} stroke="none" />
            <Shine x={52} y={26} />
          </>
        )
      case 'exitlag':
        return (
          <>
            <path
              d="M40 22C13 6 10 32 5 53Q3 77 24 62L34 52H46L56 62Q77 77 75 53C70 32 67 6 40 22Z"
              fill={jewel}
              stroke={light}
            />
            <path d="M18 37H36M27 28V46" strokeWidth="6" />
            <circle cx="50" cy="41" r="5" fill={gem} />
            <circle cx="60" cy="31" r="5" fill="white" />
          </>
        )
      case 'lan':
        return (
          <>
            <path d="M40 16 14 61H66Z" stroke={light} strokeWidth="7" fill="none" />
            {[
              [40, 16],
              [15, 59],
              [65, 59]
            ].map(([x, y]) => (
              <g key={x}>
                <circle cx={x} cy={y} r={13} fill={jewel} stroke={light} />
                <circle cx={x} cy={y} r={6} fill={gem} />
              </g>
            ))}
          </>
        )
      case 'pair':
        return (
          <g transform="rotate(-40 40 40)" fill="none">
            <rect x="3" y="24" width="44" height="32" rx="16" stroke={jewel} strokeWidth="10" />
            <rect x="33" y="24" width="44" height="32" rx="16" stroke={gem} strokeWidth="10" />
            <path d="M47 39Q47 27 34 24" stroke={light} strokeWidth="10" />
          </g>
        )
      case 'trio':
        return (
          <>
            {[0, 120, 240].map((r, i) => (
              <path
                key={i}
                transform={'rotate(' + r + ' 40 40)'}
                d="M40 4 61 40 40 27 18 40Z"
                fill={[jewel, gem, '#edff97'][i]}
                stroke={dark}
              />
            ))}
            <circle cx="40" cy="40" r="7" fill="white" />
          </>
        )
    }
    return null
  }

  function artwork() {
    switch (group) {
      case 'early':
        return grade === 10 ? (
          <g fill={gold}>
            <Laurel />
            <path d="M11 20 29 32 40 10 51 32 69 20 60 54 20 54Z" stroke="#fff4af" />
            <path d="M20 53H60L57 62H23Z" />
            <path d="M40 23 48 36 40 48 32 36Z" fill="#ed3666" stroke="#fffccd" />
            <path d="M40 25 40 36 33 36Z" fill="#ffb5d3" stroke="none" />
            <Mirror>
              <circle cx={11} cy={18} r={4} />
            </Mirror>
            <Shine x={40} y={9} />
          </g>
        ) : (
          <g fill={trim}>
            <path d="M16 4H34L49 36H30Z" fill="#4565e4" />
            <path d="M46 4H64L49 36H31Z" fill="#74caff" />
            <circle cx="40" cy="48" r="27" stroke="#ffeda4" />
            <circle cx="40" cy="48" r="21" fill={shade} />
            <path
              d="M25 42 31 37V58M50 38Q43 38 43 48T50 58 57 48 50 38"
              fill="none"
              stroke={pale}
              strokeWidth="5"
              strokeLinecap="round"
            />
            <Shine x={61} y={31} />
          </g>
        )
      case 'support':
      case 'patron': {
        const winged = group === 'patron' || target === 5
        return (
          <>
            {target === 10 && (
              <g fill={gold}>
                <Rays count={10} length={21} />
              </g>
            )}
            {winged && (
              <Mirror>
                <path d="M28 34 2 17Q2 54 33 52Z" fill={target === 5 ? gold : '#dbf4ff'} />
                <path d="M24 43 4 35Q8 60 34 57Z" fill={target === 5 ? gold : '#93c4ff'} />
              </Mirror>
            )}
            {target === 2 && (
              <path d={heart} transform="translate(-1 15) scale(.71)" fill={gold} stroke={pale} />
            )}
            <g
              transform={
                target === 2
                  ? 'translate(22 3) scale(.78)'
                  : target === 1
                    ? ''
                    : 'translate(10 10) scale(.75)'
              }
            >
              <path d={heart} fill={jewel} stroke={light} />
              <path d="M12 42 39 36 40 66Z" fill={dark} opacity=".7" stroke="none" />
              <path d="M40 66 39 36 67 42Z" fill={mid} stroke="none" />
              <path
                d="M18 28Q21 19 30 22"
                fill="none"
                stroke="#fff"
                strokeWidth="5"
                strokeLinecap="round"
              />
              {group === 'patron' && <Shine x={43} y={39} s={1.4} />}
            </g>
            {target === 3 && (
              <g fill={gold}>
                <Laurel />
                {[21, 40, 59].map((x) => (
                  <path
                    key={x}
                    d={star}
                    transform={'translate(' + (x - 9) + ' ' + (x === 40 ? 0 : 6) + ') scale(.23)'}
                  />
                ))}
              </g>
            )}
            {target === 10 && <path d={crown} transform="translate(16 -9) scale(.6)" fill={gold} />}
          </>
        )
      }
      case 'anniversary':
        return (
          <>
            <path d="M10 44Q40 34 70 44V66Q40 77 10 66Z" fill={jewel} stroke={pale} />
            <path
              d="M10 42Q40 28 70 42V53Q58 60 51 49 41 68 31 50 19 60 10 51Z"
              fill="#ff7fa4"
              stroke="#fff1d2"
            />
            <path d="M36 42V22H44V42" fill={pale} stroke={gem} />
            <path d="M40 21Q26 19 41 2 53 19 40 21Z" fill={gold} stroke="#ffb355" />
            <Mirror>
              <Shine x={16} y={23} />
            </Mirror>
          </>
        )
      case 'special':
        return (
          <g fill={gold}>
            <path d="M19 48 13 77 33 66 52 76 57 42Z" fill={shade} />
            <Rays count={10} length={24} />
            <circle cx="40" cy="39" r="24" fill={jewel} stroke={pale} />
            <path d={star} transform="translate(19 17) scale(.53)" fill={gold} />
            <Shine x={59} y={23} />
          </g>
        )
      case 'stamp':
        return (
          <g transform="rotate(-12 40 40)">
            <path
              d="M7 11H73V24C63 25 63 36 73 37V69H7V37C17 36 17 25 7 24Z"
              fill={jewel}
              stroke={light}
            />
            <path d="M13 57 29 31 39 42 49 25 67 57Z" fill={shade} />
            <path d="M41 38 49 25 57 40 49 36Z" fill="#fff" stroke="none" />
            <circle cx="24" cy="23" r="7" fill={gem} stroke="none" />
            <path d="M15 63H65" stroke={light} strokeDasharray="5 5" />
          </g>
        )
      case 'collection':
        return (
          <>
            {target === 5 && <path d="M3 7 40 24 77 7 64 54 40 71 16 54Z" fill={trim} />}
            {target === 10 && (
              <circle cx="40" cy="40" r="36" fill={shade} stroke={gem} strokeWidth="4" />
            )}
            {target === 20 && (
              <g fill={trim}>
                <Laurel />
              </g>
            )}
            {target === 30 && (
              <Mirror>
                <path d="M23 39 5 5 8 64 24 55Z" fill={gold} />
              </Mirror>
            )}
            {target === 75 && (
              <Mirror>
                <path d="M18 26 1 13 8 52 1 48 16 69 36 63Z" fill={gold} />
              </Mirror>
            )}
            {target === 100 && (
              <g fill={gold}>
                <Laurel />
                <path d={crown} transform="translate(16 -10) scale(.6)" />
              </g>
            )}

            {target === 50 && (
              <g fill={gold}>
                <Rays count={8} length={24} />
              </g>
            )}
            {target === 3 && (
              <Mirror>
                <path d="M22 30 7 16 4 38 24 61Z" fill={gem} />
              </Mirror>
            )}
            <path
              d={
                target === 1
                  ? 'M40 6 65 24 61 54 40 73 19 54 15 24Z'
                  : 'M40 5 66 22 61 60 40 73 19 60 14 22Z'
              }
              fill={jewel}
              stroke={light}
            />
            <path d="M40 6 40 24 16 23M40 72 40 57 61 59" fill={light} stroke="none" opacity=".6" />
            <path d="M15 26H65L62 55H18Z" fill={shade} stroke={light} />
            <text
              x="40"
              y="49"
              textAnchor="middle"
              fill="#fff"
              stroke="none"
              fontFamily="Arial, sans-serif"
              fontSize={target === 100 ? 22 : 25}
              fontWeight="900"
            >
              {target}
            </text>
            <Shine x={49} y={16} s={0.75} />
          </>
        )
      default: {
        const scale = starts
          ? grade === 0
            ? 0.81
            : 0.61
          : grade === 0
            ? 0.97
            : grade === 1
              ? 0.83
              : grade === 10
                ? 0.56
                : grade === 3
                  ? 0.62
                  : grade >= 6
                    ? 0.61
                    : 0.71
        return (
          <>
            {mount()}
            <g
              transform={
                'translate(40 ' +
                (starts ? 32 : grade === 10 ? 43 : grade === 3 ? 33 : grade === 2 ? 31 : 39) +
                ') scale(' +
                scale +
                ') translate(-40 -40)'
              }
            >
              {core()}
            </g>
            {grade >= 5 && !small && <Shine x={56} y={22} s={0.7} />}
          </>
        )
      }
    }
  }

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 80 80"
      className="shrink-0"
      aria-hidden="true"
    >
      <defs>
        {gradient('a', ['#fff', light, mid, dark])}
        {gradient('b', ['#fff', metal, metal, ink, metal])}
        {gradient('c', [mid, dark, ink])}
        {gradient('d', ['#fffde5', '#ffef91', '#ffc34b', '#b95f14', '#ffe68d'])}
      </defs>
      <g stroke={ink} strokeWidth={small ? 3 : 2} strokeLinejoin="round">
        {artwork()}
      </g>
    </svg>
  )
}
