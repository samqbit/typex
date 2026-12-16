import { useState, useCallback } from 'react'
import { BarChart3, LayoutDashboard, Keyboard, Cable, Zap, UserCheck, ScanText, Settings as Gear, HardDrive } from 'lucide-react'
import { Dashboard } from './pages/Dashboard.tsx'
import { Performance } from './pages/Performance.tsx'
import { Settings } from './pages/Settings.tsx'
import { Benchmark } from './modes/benchmark/Benchmark.tsx'
import { External } from './modes/external/External.tsx'
import { Bulk } from './modes/bulk/Bulk.tsx'
import { Human } from './modes/human/Human.tsx'
import { LiveOcr } from './modes/ocr/LiveOcr.tsx'
import { defaults, featureFlags, type Passage } from './settings/config.ts'
import type { Mode, Page, Result } from './types/app.ts'

const links = [
  ['dashboard', 'Dashboard', LayoutDashboard],
  ['benchmark', 'Benchmark', Keyboard],
  ['external', 'External', Cable],
  ['bulk', 'Bulk', Zap],
  ['human', 'Human', UserCheck],
  ['ocr', 'Live OCR', ScanText],
  ['performance', 'Performance', BarChart3],
] as const

export default function App() {
  const [page, setPage] = useState<Page>('dashboard')
  const [autoStart, setAutoStart] = useState(false)
  const [mode, setMode] = useState<Mode>('native')
  const [speed, setSpeed] = useState<number>(defaults.speed)
  const [passage, setPassage] = useState<Passage>(defaults.passage)
  const [cgeventEnabled, setCgeventEnabled] = useState<boolean>(featureFlags.cgeventEngineEnabled)
  const [history, setHistory] = useState<Result[]>([])
  const save = useCallback((item: Result) => setHistory((previous) => [...previous, item]), [])

  function navigate(next: Page, start = false) {
    if (next === 'benchmark') setMode('native')
    if (next === 'external') setMode('external')
    if (next === 'bulk') setMode('bulk')
    if (next === 'human') setMode('human')
    if (next === 'ocr') setMode('ocr')
    setPage(next)
    setAutoStart(start)
    window.scrollTo(0, 0)
  }

  const preferences = { speed, setSpeed, passage, setPassage }
  const analytics = { mode, setMode, history }
  const open = () => navigate('performance')

  return (
    <div className="min-h-dvh flex flex-col">
      <header>
        <div className="shell topbar flex items-center">
          <button
            aria-label="TypeX home"
            className="brand flex items-center"
            onClick={() => navigate('dashboard')}
          >
            <img src="./typex.svg" alt="" width="33" height="28" />
            Type<span>X</span>
          </button>
          <nav className="flex" aria-label="Primary">
            {links.map(([id, label, Icon]) => (
              <button
                key={id}
                aria-current={page === id ? 'page' : undefined}
                onClick={() => navigate(id)}
              >
                <Icon size={17} />
                {label}
              </button>
            ))}
          </nav>
          <div className="tools ml-auto flex items-center">
            <span className="flex items-center">
              <i />
              Engine online
            </span>
            <button
              aria-label="Settings"
              title="Settings"
              aria-current={page === 'settings' ? 'page' : undefined}
              onClick={() => navigate('settings')}
            >
              <Gear size={19} />
            </button>
          </div>
        </div>
      </header>
      <main className="shell flex-1">
        {page === 'dashboard' && (
          <Dashboard {...analytics} speed={speed} setSpeed={setSpeed} navigate={navigate} />
        )}
        {page === 'benchmark' && (
          <Benchmark {...preferences} autoStart={autoStart} history={history} save={save} open={open} />
        )}
        {page === 'external' && (
          <External {...preferences} history={history} save={save} open={open} useCgEventTransport={cgeventEnabled} />
        )}
        {page === 'bulk' && (
          <Bulk passage={passage} history={history} save={save} open={open} useCgEventTransport={cgeventEnabled} />
        )}
        {page === 'human' && (
          <Human passage={passage} history={history} save={save} open={open} useCgEventTransport={cgeventEnabled} />
        )}
        {page === 'ocr' && (
          <LiveOcr history={history} save={save} open={open} useCgEventTransport={cgeventEnabled} />
        )}
        {page === 'performance' && <Performance {...analytics} />}
        {page === 'settings' && (
          <Settings {...preferences} cgeventEnabled={cgeventEnabled} setCgeventEnabled={setCgeventEnabled} />
        )}
      </main>
      <footer className="shell flex justify-between items-center">
        <span>TypeX v0.2.0</span>
        <span className="flex gap-2 items-center">
          <HardDrive size={14} />
          Local session
        </span>
      </footer>
    </div>
  )
}
