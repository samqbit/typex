import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Result } from '../types/app.ts'

export default function Trend({ sessions, color }: { sessions: Result[]; color: string }) {
  const data = sessions.map(({ wpm }, i) => ({
    run: i + 1,
    wpm: wpm == null ? null : Number(wpm.toFixed(2)),
  }))
  return (
    <ResponsiveContainer width="100%" height={200}>
      <LineChart data={data} margin={{ top: 15, right: 24, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="#272b31" vertical={false} />
        <XAxis
          dataKey="run"
          tickFormatter={(v) => '#' + v}
          tick={{ fill: '#a3a9b4' }}
          tickLine={false}
          fontSize={12}
        />
        <YAxis tick={{ fill: '#a3a9b4' }} tickLine={false} axisLine={false} fontSize={12} />
        <Tooltip
          labelFormatter={(v) => 'Run ' + v}
          contentStyle={{ background: '#15171c', borderColor: '#41454d' }}
        />
        <Line name="WPM" dataKey="wpm" stroke={color} strokeWidth={2} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  )
}
