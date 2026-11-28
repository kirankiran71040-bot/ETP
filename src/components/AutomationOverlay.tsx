import React from 'react';
import { MousePointer2 } from 'lucide-react';
import { useAutomation } from '../context/AutomationContext';

export function AutomationOverlay() {
  const { cursor, runState } = useAutomation();

  if (!cursor.visible || runState !== 'running') {
    return null;
  }

  return (
    <div
      aria-live="polite"
      className="fixed top-0 left-0 z-[100] pointer-events-none transition-transform duration-300 ease-out"
      style={{
        transform: `translate3d(${cursor.x}px, ${cursor.y}px, 0)`,
      }}
    >
      <div className="relative flex items-start gap-2">
        {/* Click pulse ring */}
        {cursor.clicking && (
          <span className="absolute -top-2.5 -left-2.5 w-8 h-8 rounded-full border-2 border-teal-500 bg-teal-400/25 animate-ping" />
        )}

        {/* Cursor pointer */}
        <div
          className={`transition-transform duration-150 ${
            cursor.clicking ? 'scale-90' : 'scale-100'
          }`}
        >
          <MousePointer2
            className="w-6 h-6 text-slate-900 fill-teal-500 drop-shadow-md"
            strokeWidth={2}
          />
        </div>

        {/* Live Action Label Pill */}
        {cursor.label && (
          <div className="mt-4 ml-1 bg-slate-900 text-white text-sm font-medium px-3 py-1.5 rounded-md shadow-lg border border-teal-500/60 max-w-[280px] whitespace-nowrap truncate">
            {cursor.label}
          </div>
        )}
      </div>
    </div>
  );
}
