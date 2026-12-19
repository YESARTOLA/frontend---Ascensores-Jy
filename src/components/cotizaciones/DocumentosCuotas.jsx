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
 * Desglose por cuota de una cotización de Proyectos: cada cuota con sus
 * facturas, constancias de pago, detracciones y documentos adicionales (uno o
 * varios archivos por casilla), en miniatura como la foto de los ítems.
 *
 * Los documentos son de la cotización y se ligan al NÚMERO de cuota, no a la
 * versión: se ven en cualquier versión que tenga esa cuota. Si un documento
 * quedó en una cuota que ya no figura en el plan de la versión que se mira, la
 * fila se muestra aparte para no perderlo (solo ver o quitar).
 *
 * Props:
 *   cot       — cotización (usa id y cuotas_documentos)
 *   version   — versión que se está mirando (su plan de cuotas)
 *   editable  — puede adjuntar / quitar
 *   onCambio  — (documentos) => void con la lista vigente tras cada cambio
 */
export default function DocumentosCuotas({ cot, version, editable, onCambio }) {
  const toast = useToast();
  const carga = useCargaArchivos();
  // Operación en curso: { casilla: "numero:tipo", idDocumento? }. Bloquea las
  // demás casillas mientras sube o quita.
  const [ocupada, setOcupada] = useState(null);

  const docs = cot.cuotas_documentos || [];
  // Casilla ("numero:tipo") → documentos de esa casilla, en orden de carga.
  const porCasilla = useMemo(() => {
    const m = new Map();
    for (const d of docs) {
      const k = `${d.numero_cuota}:${d.tipo}`;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(d);
    }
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

  const cantidad = (numero, tipo) => porCasilla.get(`${numero}:${tipo}`)?.length || 0;
  const { filas, orden } = useOrdenLocal(filasBase, {
    numero: 'numero_cuota',
    vencimiento: 'fecha_vencimiento',
    monto: c => (c.monto == null ? null : Number(c.monto)),
    ...Object.fromEntries(TIPOS_DOCUMENTO_CUOTA.map(t => [t.codigo, c => cantidad(c.numero_cuota, t.codigo)]))
  });

  const totalDocs = docs.length;
  const cuotasPlan = filasBase.filter(c => !c.fueraDelPlan);
  const totalCasillas = cuotasPlan.length * TIPOS_DOCUMENTO_CUOTA.length;
  const casillasConDoc = cuotasPlan.reduce(
    (acc, c) => acc + TIPOS_DOCUMENTO_CUOTA.filter(t => cantidad(c.numero_cuota, t.codigo) > 0).length, 0);

  // Sube uno o varios archivos a la casilla, uno detrás de otro: cada uno se
  // liga a la cuota apenas termina de subir, así un fallo a mitad de camino no
  // se lleva los que ya quedaron adjuntados.
  const subir = async (numero, tipo, files) => {
    const lista = Array.from(files || []);
    if (lista.length === 0 || ocupada) return;
    setOcupada({ casilla: `${numero}:${tipo}` });
    const etiqueta = etiquetaDocumentoCuota(tipo);
    let ultimaLista = null;
    let adjuntados = 0;
    try {
      await carga.subirVarios(lista, 'cotizaciones', {
        onArchivoSubido: async (arch) => {
          const r = await cotizacionesService.adjuntarDocumentoCuota(cot.id, numero, tipo, arch.id);
          ultimaLista = Array.isArray(r) ? r : [];
          adjuntados += 1;
        }
      });
      toast.success(`${adjuntados === 1 ? 'Documento adjuntado' : `${adjuntados} documentos adjuntados`} · Cuota ${numero} · ${etiqueta}`);
    } catch (err) {
      if (!err?.cancelado) {
        const motivo = err.response?.data?.error || 'No se pudo adjuntar el documento';
        toast.error(adjuntados ? `${motivo} (se adjuntaron ${adjuntados} de ${lista.length})` : motivo);
      }
    } finally {
      if (ultimaLista) onCambio(ultimaLista);
      setOcupada(null);
    }
  };

  const quitar = async (numero, tipo, doc) => {
    if (ocupada) return;
    const nombre = doc.archivo?.nombre_original;
    if (!confirm(`¿Quitar ${nombre ? `«${nombre}»` : 'este documento'} (${etiquetaDocumentoCuota(tipo)}) de la cuota ${numero}?`)) return;
    setOcupada({ casilla: `${numero}:${tipo}`, idDocumento: doc.id });
    try {
      const lista = await cotizacionesService.quitarDocumentoCuota(cot.id, numero, tipo, doc.id);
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
            Cada cuota guarda sus facturas, constancias de pago, detracciones y documentos adicionales:
            en cada casilla se pueden adjuntar uno o varios archivos.
            Esta documentación queda solo en la cotización: no se copia al proyecto al aprobar.
          </p>
        </div>
        <span className="badge-gray" title="Archivos adjuntados y casillas de las cuotas del plan que ya tienen al menos uno">
          {totalDocs} documento(s) · {casillasConDoc} de {totalCasillas} casillas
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
                <ThOrden key={t.codigo} campo={t.codigo} orden={orden} className="min-w-[10rem]"
                  title={`Cantidad de archivos de ${t.etiqueta.toLowerCase()}. Pulsa para ordenar.`}>
                  {t.corta || t.etiqueta}
                </ThOrden>
              ))}
            </tr>
          </thead>
          <tbody>
            {filas.map(c => {
              const n = c.numero_cuota;
              const tiposConDoc = TIPOS_DOCUMENTO_CUOTA.filter(t => cantidad(n, t.codigo) > 0).length;
              return (
                <tr key={n} className={`table-row-hover ${c.fueraDelPlan ? 'bg-amber-50/40' : ''}`}>
                  <td className="table-td align-top">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">Cuota {n}</span>
                      <span className={`text-[10px] font-semibold ${tiposConDoc === TIPOS_DOCUMENTO_CUOTA.length ? 'text-emerald-700' : 'text-carbon-400'}`}
                        title="Tipos de documento con al menos un archivo">
                        {tiposConDoc}/{TIPOS_DOCUMENTO_CUOTA.length}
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
                        <CeldaDocumentos
                          docs={porCasilla.get(casilla) || []}
                          etiqueta={`${t.etiqueta} · cuota ${n}`}
                          // Una cuota fuera del plan ya no admite documentos
                          // nuevos (el backend lo rechaza): solo ver o quitar.
                          puedeSubir={editable && !c.fueraDelPlan}
                          puedeQuitar={editable}
                          subiendo={ocupada?.casilla === casilla && !ocupada.idDocumento}
                          quitandoId={ocupada?.casilla === casilla ? ocupada.idDocumento : null}
                          bloqueada={!!ocupada}
                          onSubir={files => subir(n, t.codigo, files)}
                          onQuitar={doc => quitar(n, t.codigo, doc)}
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

// Casilla de una cuota y un tipo: las miniaturas de sus documentos (cada una
// abre la vista previa y trae su × para quitarla) y el botón «+» para sumar
// uno o varios archivos más.
function CeldaDocumentos({ docs, etiqueta, puedeSubir, puedeQuitar, subiendo, quitandoId, bloqueada, onSubir, onQuitar }) {
  const { open } = useFilePreview();
  const inputRef = useRef(null);
  const elegir = (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length) onSubir(files);
  };

  if (docs.length === 0 && !puedeSubir) return <span className="text-slate-400 text-xs">—</span>;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {docs.map((doc, i) => {
        const archivo = doc.archivo;
        const nombre = archivo?.nombre_original || 'ver archivo';
        const posicion = docs.length > 1 ? ` (${i + 1} de ${docs.length})` : '';
        const quitando = quitandoId === doc.id;
        return (
          <div key={doc.id} className={`relative shrink-0 ${quitando ? 'opacity-40' : ''}`}>
            <button type="button" onClick={() => archivo && open(archivo)}
              title={`${etiqueta}${posicion}: ${nombre}`}
              className="block rounded ring-1 ring-slate-200 hover:ring-brand-300 transition">
              {esImagen(archivo)
                ? <img src={assetUrl(archivo.ruta_almacenamiento)} alt={`${etiqueta}${posicion}`} className="h-10 w-10 object-cover rounded" />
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
            {puedeQuitar && (
              <button type="button" onClick={() => onQuitar(doc)} disabled={bloqueada}
                title={`Quitar ${nombre}`}
                aria-label={`Quitar ${nombre} (${etiqueta})`}
                className="absolute -top-1.5 -right-1.5 h-4 w-4 rounded-full bg-white ring-1 ring-carbon-200 text-carbon-400 hover:text-rose-600 hover:ring-rose-300 grid place-items-center text-[11px] leading-none shadow-sm transition disabled:opacity-40 disabled:pointer-events-none">
                ×
              </button>
            )}
          </div>
        );
      })}
      {puedeSubir && (
        <>
          <button type="button" onClick={() => inputRef.current?.click()} disabled={bloqueada}
            title={docs.length ? `Agregar más archivos a ${etiqueta}` : `Subir ${etiqueta} (puedes elegir varios archivos)`}
            aria-label={docs.length ? `Agregar más archivos a ${etiqueta}` : `Subir ${etiqueta}`}
            className="h-10 w-10 rounded border border-dashed border-carbon-300 text-carbon-400 hover:border-brand-400 hover:text-brand-600 grid place-items-center text-lg leading-none transition disabled:opacity-40 disabled:pointer-events-none">
            {subiendo ? <span className="text-[10px]">…</span> : '+'}
          </button>
          <input ref={inputRef} type="file" multiple className="hidden" onChange={elegir} disabled={bloqueada} />
        </>
      )}
    </div>
  );
}
