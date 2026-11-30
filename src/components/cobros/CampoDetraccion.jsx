import { useEffect } from 'react';
import { formatMonto } from '../../utils/formatters.js';
import { PORCENTAJES_DETRACCION, montoDetraccionExacto, montoDetraccionSugerido } from '../../utils/detraccion.js';

/**
 * Campo «Detracción» del formulario de abono (registrar y corregir).
 *
 * Se elige el PORCENTAJE que el cliente descuenta del abono; el monto se
 * calcula solo (en soles, redondeado a soles enteros como lo deposita SUNAT) y
 * puede ajustarse a mano. El abono se sigue imputando al cobro por su monto
 * completo: la detracción queda pendiente hasta registrar su depósito.
 *
 * Props:
 *   monto    — monto del abono (texto del input)
 *   moneda   — moneda del cobro
 *   value    — { porcentaje_detraccion, monto_detraccion, detraccion_manual }
 *   onChange — (patch) => void; el padre lo mezcla en su estado
 *   minimo   — lo ya depositado de esta detracción (al corregir un abono)
 */
export default function CampoDetraccion({ monto, moneda = 'PEN', value, onChange, minimo = 0 }) {
  const pct = value?.porcentaje_detraccion ?? '';
  const montoDet = value?.monto_detraccion ?? '';
  const manual = !!value?.detraccion_manual;
  const conDetraccion = String(pct).trim() !== '';

  // Mientras no se ajuste a mano, el monto sigue al porcentaje y al abono.
  useEffect(() => {
    if (manual) return;
    const s = montoDetraccionSugerido(monto, pct, moneda);
    const txt = s === null ? '' : s.toFixed(2);
    if (txt !== montoDet) onChange({ monto_detraccion: txt });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monto, pct, moneda, manual]);

  const elegir = (p) => onChange({ porcentaje_detraccion: p === null ? '' : String(p), detraccion_manual: false, ...(p === null ? { monto_detraccion: '' } : {}) });

  const exacto = montoDetraccionExacto(monto, pct);
  const montoNum = Number(montoDet);
  const hayMonto = conDetraccion && Number.isFinite(montoNum) && montoNum > 0;
  const neto = hayMonto && Number(monto) > 0 ? Math.max(0, Math.round((Number(monto) - montoNum) * 100) / 100) : null;
  const redondeado = !manual && hayMonto && exacto !== null && Math.round(exacto * 100) !== Math.round(montoNum * 100);
  const chip = (activo) => `rounded-md px-2 py-0.5 text-[11px] font-medium ring-1 transition ${activo
    ? 'bg-brand-600 text-white ring-brand-600'
    : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-50 hover:text-brand-700'}`;

  return (
    <div className="rounded-lg ring-1 ring-slate-200 bg-slate-50/60 p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="label !mb-0">Detracción</span>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Porcentaje de detracción">
          <button type="button" className={chip(!conDetraccion)} onClick={() => elegir(null)}>Sin detracción</button>
          {PORCENTAJES_DETRACCION.map(p => (
            <button key={p} type="button" className={chip(Number(pct) === p)} onClick={() => elegir(p)}>{p}%</button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-[11px] text-slate-500">Porcentaje</label>
          <div className="relative">
            <input
              type="number" step="0.01" min="0" max="99.99" className="input pr-8"
              placeholder="Sin detracción"
              value={pct}
              onChange={e => onChange({ porcentaje_detraccion: e.target.value, detraccion_manual: false })}
            />
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-slate-400">%</span>
          </div>
        </div>
        <div>
          <label className="text-[11px] text-slate-500">Monto de detracción</label>
          <input
            type="number" step="0.01" min="0" className="input"
            placeholder="—"
            disabled={!conDetraccion}
            value={montoDet}
            onChange={e => onChange({ monto_detraccion: e.target.value, detraccion_manual: true })}
          />
        </div>
      </div>
      {conDetraccion ? (
        <div className="text-[11px] text-slate-500 space-y-0.5">
          {redondeado && (
            <p>
              {pct}% de {formatMonto(monto, moneda)} = {formatMonto(exacto, moneda)} → {formatMonto(montoNum, moneda)}: la detracción se deposita sin decimales.
            </p>
          )}
          {manual && (
            <p>
              Monto ajustado a mano.{' '}
              <button type="button" className="text-brand-700 hover:underline" onClick={() => onChange({ detraccion_manual: false })}>Recalcular</button>
            </p>
          )}
          {neto !== null && (
            <p>
              Neto que recibe la empresa por este abono: <span className="font-mono text-slate-700">{formatMonto(neto, moneda)}</span>.
              {' '}El abono descuenta el saldo por su monto completo; el depósito de la detracción se registra después, cuando el cliente lo haga.
            </p>
          )}
          {minimo > 0 && (
            <p className="text-amber-700">Ya se depositaron {formatMonto(minimo, moneda)} de esta detracción: no puede quedar por debajo.</p>
          )}
        </div>
      ) : (
        <p className="text-[11px] text-slate-500">Si el cliente descuenta detracción de este abono, indica el porcentaje: quedará pendiente hasta registrar su depósito.</p>
      )}
    </div>
  );
}
