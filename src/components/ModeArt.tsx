// Isometric illustrations share the same projected grid and edge lighting.
const rows = [
  ['esc', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '–', '='],
  ['tab', 'Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P', '[', ']'],
  ['caps', 'A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', ';', "'"],
  ['shift', 'Z', 'X', 'C', 'V', 'B', 'N', 'M', ',', '.', '/'],
  ['ctrl', 'fn', 'alt', 'space', 'alt', 'fn', 'ctrl'],
]
const sizes: Record<string, number> = { tab: 1.5, caps: 1.85, shift: 2.3, ctrl: 1.3, alt: 1.2, space: 6 }

function Keyboard() {
  return (
    <g transform="translate(22 112)">
      {[17, 13, 4, 0].map((h, i) => (
        <rect
          key={h}
          transform={plane(0, h)}
          x="-10"
          y="-10"
          width="425"
          height="169"
          rx="10"
          fill={['#081a19', '#0c3127', '#1d5142', '#0a1918'][i]}
          stroke="currentColor"
          strokeOpacity={i === 3 ? 0.9 : 0.58}
        />
      ))}
      {rows.map((row, y) => {
        let offset = 0
        return row
          .map((letter) => {
            const width = (sizes[letter] ?? 1) * 30
            const x = offset
            offset += width
            const glow = ['esc', 'X', 'space'].includes(letter)
            return (
              <g key={x}>
                {[0, -4, -10].map((h, i) => (
                  <rect
                    key={h}
                    transform={plane(x * 0.91 + y * 24, h - x * 0.44 + y * 17.4)}
                    width={width - 3}
                    height="27"
                    rx="4"
                    stroke={glow ? '#9affce' : '#62dfa7'}
                    strokeOpacity={i === 1 ? 0.25 : 0.82}
                    strokeWidth=".95"
                    fill={
                      glow
                        ? ['#226f55', '#2bab75', 'url(#keyGlow)'][i]
                        : ['#0d4535', '#0e372a', 'url(#key)'][i]
                    }
                  />
                ))}
                <text
                  transform={plane(x * 0.91 + y * 24, -10 - x * 0.44 + y * 17.4)}
                  x={(width - 3) / 2}
                  y="17"
                  textAnchor="middle"
                  fontSize={letter.length > 1 ? 8 : 11}
                  fontWeight="600"
                  fontFamily="monospace"
                  fill={glow ? '#094431' : '#91f8c4'}
                >
                  {letter === 'space' ? '' : letter}
                </text>
              </g>
            )
          })
          .reverse()
      })}
    </g>
  )
}

function plane(x: number, y: number) {
  return 'matrix(.91 -.44 .8 .58 ' + x + ' ' + y + ')'
}

function Windows() {
  return (
    <g>
      {[2, 1, 0].map((i) => (
        <g key={i} transform={'translate(' + (44 + i * 37) + ' ' + (96 - i * 3) + ') skewY(-23)'}>
          <rect x="6" y="4" width="153" height="122" rx="10" fill="#36275c" stroke="#936bd5" />
          <rect
            width="153"
            height="122"
            rx="10"
            fill="url(#window)"
            stroke="#ceafff"
            strokeWidth="1.5"
          />
          <path d="M0 25H153" stroke="#bc93fe" />
          {[13, 23, 33].map((x) => (
            <circle key={x} cx={x} cy="13" r="2.45" fill="#cdaaff" />
          ))}
          {i === 0 && (
            <>
              <path
                d="M51 53l23 19-23 19M80 92h25"
                stroke="#ac62ff"
                strokeWidth="11"
                filter="url(#blur)"
                fill="none"
              />
              <path
                d="M51 53l23 19-23 19M80 92h25"
                stroke="#dfc7ff"
                strokeWidth="6"
                strokeLinecap="square"
                fill="none"
              />
            </>
          )}
        </g>
      ))}
      <g stroke="currentColor" fill="none">
        <path d="M209 166v39l-40 18v22M227 154v22l39 21h45M244 149l38 21h42M76 70L49 55V22" />
        {[
          [209, 205],
          [169, 223],
          [266, 197],
          [282, 170],
          [49, 55],
        ].map(([x, y]) => (
          <circle key={x} cx={x} cy={y} r="3.5" fill="#cfadff" />
        ))}
      </g>
    </g>
  )
}

export function ModeArt({ native }: { native: boolean }) {
  const grid = native ? 'nativeGrid' : 'externalGrid'
  return (
    <svg className="mode-art" viewBox="0 0 300 250" aria-hidden="true">
      <defs>
        <pattern
          id={grid}
          width="35"
          height="35"
          patternUnits="userSpaceOnUse"
          patternTransform={plane(0, 0)}
        >
          <path d="M0 35V0H35" fill="none" stroke="currentColor" strokeWidth="1" opacity=".27" />
          <circle r="2" fill="currentColor" opacity=".48" />
        </pattern>
        {native ? (
          <>
            <linearGradient id="key" x2=".5" y2="1">
              <stop stopColor="#235747" />
              <stop offset="1" stopColor="#0a201e" />
            </linearGradient>
            <linearGradient id="keyGlow" x2=".4" y2="1">
              <stop stopColor="#a9ffce" />
              <stop offset="1" stopColor="#39e89d" />
            </linearGradient>
          </>
        ) : (
          <>
            <filter id="blur" x="-70%" y="-70%" width="240%" height="240%">
              <feGaussianBlur stdDeviation="6" />
            </filter>
            <linearGradient id="window" x2=".6" y2="1">
              <stop stopColor="#67449a" />
              <stop offset=".35" stopColor="#322454" />
              <stop offset="1" stopColor="#18142d" />
            </linearGradient>
          </>
        )}
      </defs>
      <rect x="-110" y="-60" width="500" height="400" fill={'url(#' + grid + ')'} />
      <g fill="currentColor">
        {[
          [10, 57],
          [34, 214],
          [85, 42],
          [223, 226],
          [276, 36],
          [120, 236],
          [8, 180],
        ].map(([x, y], i) => (
          <path
            key={x}
            transform={'translate(' + x + ' ' + y + ')'}
            d={i % 2 ? 'M-4 0H4M0-4V4' : 'M0 0h3v3H0Z'}
            stroke="currentColor"
          />
        ))}
      </g>
      {native ? <Keyboard /> : <Windows />}
    </svg>
  )
}
