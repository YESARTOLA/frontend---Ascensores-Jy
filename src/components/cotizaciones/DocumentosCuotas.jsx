import { useMemo, useRef, useState } from 'react';
import { cotizacionesService, assetUrl } from '../../services';
import { useToast } from '../common/Toast.jsx';
import { useFilePreview } from '../common/FilePreview.jsx';
import BarraProgresoCarga from '../common/BarraProgresoCarga.jsx';
import ThOrden from '../common/ThOrden.jsx';
import useCargaArchivos from '../../hooks/useCargaArchivos.js';
import { useOrdenLocal } from '../../hooks/useOrdenTabla.js';
import { formatFecha, formatMonto } from '../../utils/formatters.js';
import { TIPOS_DOCUMENTO_CUOTA, etiquetaDocumentoCuota, cuotasDeVersion } from '../../utils/documentosCuotaCotizacion.js';

/**
 * Desglose por cuota de una cotización de Proyectos: cada cuota con su
 * factura, constancia de pago, detracción y un documento adicional (un archivo
 * por tipo), en miniatura como la foto de los ítems.
 *
 * Los documentos son de la cotización y se ligan al NÚMERO de cuota, no a la
 * versión: se ven en cualquier versión que tenga esa cuota. Si un documento
 * quedó en una cuota que ya no figura en el plan de la versión que se mira, la
 * fila se muestra aparte para no perderlo (solo ver o quitar).
 *
 * Props:
 *   cot       — cotización (usa id y cuotas_documentos)
 *   version   — versión que se está mirando (su plan de cuotas)
 *   editable  — puede adjuntar / cambiar / quitar
 *   onCambio  — (documentos) => void con la lista vigente tras cada cambio
 */
export default function DocumentosCuotas({ cot, version, editable, onCambio }) {
  const toast = useToast();
  const carga = useCargaArchivos();
  // Casilla en curso ("numero:tipo"): bloquea las demás mientras sube o quita.
  const [ocupada, setOcupada] = useState(null);

  const docs = cot.cuotas_documentos || [];
  const porCasilla = useMemo(() => {
    const m = new Map();
    for (const d of docs) m.set(`${d.numero_cuota}:${d.tipo}`, d);
    return m;
  }, [docs]);

  const filasBase = useMemo(() => {
    const cuotas = cuotasDeVersion(version).map(c => ({ ...c, fueraDelPlan: false }));
    const enPlan = new Set(cuotas.map(c => c.numero_cuota));
    const huerfanas = [...new Set(docs.map(d => d.numero_cuota))]
      .filter(n => !enPlan.has(n))
      .map(n => ({ numero_cuota: n, fecha_vencimiento: null, monto: null, observacion: '', fueraDelPlan: true }));
    return [...cuotas, ...huerfanas].sort((a, b) => a.numero_cuota - b.numero_cuota);
  }, [version, docs]);

  const tiene = (numero, tipo) => (porCasilla.has(`${numero}:${tipo}`) ? 1 : 0);
  const { filas, orden } = useOrdenLocal(filasBase, {
    numero: 'numero_cuota',
    vencimiento: 'fecha_vencimiento',
    monto: c => (c.monto == null ? null : Number(c.monto)),
    ...Object.fromEntries(TIPOS_DOCUMENTO_CUOTA.map(t => [t.codigo, c => tiene(c.numero_cuota, t.codigo)]))
  });

  const totalDocs = docs.length;
  const totalCasillas = filasBase.filter(c => !c.fueraDelPlan).length * TIPOS_DOCUMENTO_CUOTA.length;

  const subir = async (numero, tipo, file) => {
    if (!file || ocupada) return;
    const casilla = `${numero}:${tipo}`;
    const reemplaza = porCasilla.has(casilla);
    setOcupada(casilla);
    try {
      const arch = await carga.subirUno(file, 'cotizaciones');
      const lista = await cotizacionesService.adjuntarDocumentoCuota(cot.id, numero, tipo, arch.id);
      onCambio(Array.isArray(lista) ? lista : []);
      toast.success(`${reemplaza ? 'Documento reemplazado' : 'Documento adjuntado'} · Cuota ${numero} · ${etiquetaDocumentoCuota(tipo)}`);
    } catch (err) {
      if (!err?.cancelado) toast.error(err.response?.data?.error || 'No se pudo adjuntar el documento');
    } finally {
      setOcupada(null);
    }
  };

  const quitar = async (numero, tipo) => {
    if (ocupada) return;
    if (!confirm(`¿Quitar el documento «${etiquetaDocumentoCuota(tipo)}» de la cuota ${numero}?`)) return;
    setOcupada(`${numero}:${tipo}`);
    try {
      const lista = await cotizacionesService.quitarDocumentoCuota(cot.id, numero, tipo);
      onCambio(Array.isArray(lista) ? lista : []);
      toast.success('Documento quitado');
    } catch (err) {
      toast.error(err.response?.data?.error || 'No se pudo quitar el documento');
    } finally {
      setOcupada(null);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-sm font-semibold text-carbon-800">Desglose por cuota</div>
          <p className="text-xs text-carbon-500 mt-0.5 max-w-2xl">
            Cada cuota guarda su factura, constancia de pago, detracción y un documento adicional.
            Esta documentación queda solo en la cotización: no se copia al proyecto al aprobar.
          </p>
        </div>
        <span className="badge-gray" title="Documentos adjuntados sobre el total de casillas de las cuotas del plan">
          {totalDocs} de {totalCasillas} documento(s)
        </span>
      </div>

      <BarraProgresoCarga carga={carga} />

      <div className="overflow-x-auto">
        <table className="table-base">
          <thead>
            <tr>
              <ThOrden campo="numero" orden={orden} className="w-40">Cuota</ThOrden>
              <ThOrden campo="vencimiento" orden={orden} className="w-28">Vencimiento</ThOrden>
              <ThOrden campo="monto" orden={orden} className="text-right w-32">Monto</ThOrden>
              {TIPOS_DOCUMENTO_CUOTA.map(t => (
                <ThOrden key={t.codigo} campo={t.codigo} orden={orden} className="min-w-[9rem]"
                  title={`Con o sin ${t.etiqueta.toLowerCase()}. Pulsa para ordenar.`}>
                  {t.corta || t.etiqueta}
                </ThOrden>
              ))}
            </tr>
          </thead>
          <tbody>
            {filas.map(c => {
              const n = c.numero_cuota;
              const docsCuota = TIPOS_DOCUMENTO_CUOTA.filter(t => tiene(n, t.codigo)).length;
              return (
                <tr key={n} className={`table-row-hover ${c.fueraDelPlan ? 'bg-amber-50/40' : ''}`}>
                  <td className="table-td align-top">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">Cuota {n}</span>
                      <span className={`text-[10px] font-semibold ${docsCuota === TIPOS_DOCUMENTO_CUOTA.length ? 'text-emerald-700' : 'text-carbon-400'}`}>
                        {docsCuota}/{TIPOS_DOCUMENTO_CUOTA.length}
                      </span>
                    </div>
                    {c.fueraDelPlan
                      ? <div className="text-[11px] text-amber-700 mt-0.5">No figura en el plan de esta versión</div>
                      : c.observacion && <div className="text-[11px] text-carbon-500 mt-0.5 line-clamp-2">{c.observacion}</div>}
                  </td>
                  <td className="table-td align-top">{formatFecha(c.fecha_vencimiento)}</td>
                  <td className="table-td align-top text-right font-medium">
                    {c.monto == null ? <span className="text-carbon-300">—</span> : formatMonto(c.monto, version.moneda)}
                  </td>
                  {TIPOS_DOCUMENTO_CUOTA.map(t => {
                    const casilla = `${n}:${t.codigo}`;
                    return (
                      <td key={t.codigo} className="table-td align-top">
                        <CeldaDocumento
                          doc={porCasilla.get(casilla)}
                          etiqueta={`${t.etiqueta} · cuota ${n}`}
                          // Una cuota fuera del plan ya no admite documentos
                          // nuevos (el backend lo rechaza): solo ver o quitar.
                          puedeSubir={editable && !c.fueraDelPlan}
                          puedeQuitar={editable}
                          enCurso={ocupada === casilla}
                          bloqueada={!!ocupada}
                          onSubir={file => subir(n, t.codigo, file)}
                          onQuitar={() => quitar(n, t.codigo)}
                        />
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function esImagen(archivo) {
  const mime = archivo?.mime_type || '';
  if (mime.startsWith('image/')) return true;
  const ext = (archivo?.nombre_original || '').split('.').pop()?.toLowerCase();
  return ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'avif'].includes(ext);
}

function extension(archivo) {
  const partes = (archivo?.nombre_original || '').split('.');
  return partes.length > 1 ? partes.pop().slice(0, 4).toUpperCase() : 'DOC';
}

// Casilla de un documento: miniatura (abre la vista previa) con Cambiar /
// Quitar, o el botón para subirlo.
function CeldaDocumento({ doc, etiqueta, puedeSubir, puedeQuitar, enCurso, bloqueada, onSubir, onQuitar }) {
  const { open } = useFilePreview();
  const inputRef = useRef(null);
  const elegir = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) onSubir(file);
  };
  const input = <input ref={inputRef} type="file" className="hidden" onChange={elegir} disabled={bloqueada} />;

  if (!doc) {
    if (!puedeSubir) return <span className="text-slate-400 text-xs">—</span>;
    return (
      <>
        <button type="button" onClick={() => inputRef.current?.click()} disabled={bloqueada}
          title={`Subir ${etiqueta}`}
          aria-label={`Subir ${etiqueta}`}
          className="h-10 w-10 rounded border border-dashed border-carbon-300 text-carbon-400 hover:border-brand-400 hover:text-brand-600 grid place-items-center text-lg leading-none transition disabled:opacity-40 disabled:pointer-events-none">
          {enCurso ? <span className="text-[10px]">…</span> : '+'}
        </button>
        {input}
      </>
    );
  }

  const archivo = doc.archivo;
  const verArchivo = () => archivo && open(archivo);
  return (
    <div className="flex items-center gap-2">
      <button type="button" onClick={verArchivo} title={`${etiqueta}: ${archivo?.nombre_original || 'ver archivo'}`}
        className="shrink-0 rounded ring-1 ring-slate-200 hover:ring-brand-300 transition">
        {esImagen(archivo)
          ? <img src={assetUrl(archivo.ruta_almacenamiento)} alt={etiqueta} className="h-10 w-10 object-cover rounded" />
          : (
            <span className="h-10 w-10 rounded bg-white grid place-items-center">
              <span className="flex flex-col items-center leading-none">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
                  strokeLinecap="round" strokeLinejoin="round" className="text-brand-600">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" />
                </svg>
                <span className="text-[8px] font-bold text-carbon-500 mt-0.5">{extension(archivo)}</span>
              </span>
            </span>
          )}
      </button>
      {(puedeSubir || puedeQuitar) && (
        <div className="flex flex-col items-start gap-0.5 min-w-0">
          {enCurso ? (
            <span className="text-[11px] text-carbon-500">Procesando…</span>
          ) : (
            <>
              {puedeSubir && (
                <button type="button" onClick={() => inputRef.current?.click()} disabled={bloqueada}
                  className="text-[11px] text-carbon-500 hover:text-brand-700 hover:underline disabled:opacity-40">
                  Cambiar
                </button>
              )}
              {puedeQuitar && (
                <button type="button" onClick={onQuitar} disabled={bloqueada}
                  className="text-[11px] text-carbon-400 hover:text-rose-600 hover:underline disabled:opacity-40">
                  Quitar
                </button>
              )}
            </>
          )}
          {input}
        </div>
      )}
    </div>
  );
}
