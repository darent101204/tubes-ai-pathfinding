import { ArrowRight } from 'lucide-react';

/**
 * Komponen wordmark "pathfinder":
 * - "path" menggunakan font Poppins (geometris tegas)
 * - "finder" menggunakan font Symphony (display/script ekspresif)
 */
export function PathfinderWordmark({ sizeClass = 'text-6xl sm:text-7xl lg:text-8xl' }) {
  return (
    <span className={`inline-flex items-baseline select-none leading-none ${sizeClass}`}>
      <span
        style={{ fontFamily: "'Poppins', sans-serif" }}
        className="font-bold tracking-tight text-white"
      >
        path
      </span>
      <span
        style={{ fontFamily: "'Symphony', cursive, serif" }}
        className="font-normal text-sky-300 ml-0.5 text-[1.18em]"
      >
        finder
      </span>
    </span>
  );
}

/**
 * Landing Page 1-layar penuh (non-scrollable) dengan latar video ber-brightness rendah
 * dan judul sistem "pathfinder" tepat di tengah layar.
 */
export default function LandingPage({ onEnterSimulator }) {
  return (
    <div className="relative h-screen w-screen overflow-hidden bg-slate-950 text-white flex flex-col">
      {/* Background Video dengan Brightness Diturunkan & Vignette Gelap */}
      <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
        <video
          autoPlay
          loop
          muted
          playsInline
          preload="auto"
          className="w-full h-full object-cover brightness-[0.45] contrast-[1.06] scale-[1.01]"
        >
          <source src="/videos/bg.mp4" type="video/mp4" />
        </video>
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(circle at center, rgba(2, 6, 23, 0.35) 0%, rgba(2, 6, 23, 0.68) 100%)',
          }}
        />
      </div>

      {/* Center Stage */}
      <main className="relative z-10 flex-1 min-h-0 flex flex-col items-center justify-center text-center px-6">
        <div className="max-w-3xl w-full flex flex-col items-center space-y-7">
          {/* Nama Sistem di Tengah Layar */}
          <h1 aria-label="pathfinder" className="py-1">
            <PathfinderWordmark sizeClass="text-7xl sm:text-8xl lg:text-[124px]" />
          </h1>

          <p className="text-base sm:text-xl lg:text-[22px] text-slate-200 leading-relaxed max-w-2xl">
            Sistem pencarian rute optimal berbasis web pada jaringan koridor jalan &amp;
            rute antarpulau Seluruh Indonesia menggunakan{' '}
            <span className="font-semibold text-white">
              BFS, DFS, UCS, Greedy Best-First, dan A*
            </span>
            .
          </p>

          {/* CTA Utama */}
          <div className="pt-2">
            <button
              type="button"
              onClick={onEnterSimulator}
              className="inline-flex items-center gap-2.5 px-8 py-4 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-base sm:text-lg font-semibold transition-colors cursor-pointer shadow-sm"
            >
              <span>Mulai Simulasi Rute</span>
              <ArrowRight className="w-5 h-5" />
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
