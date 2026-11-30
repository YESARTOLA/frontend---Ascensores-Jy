import { useEffect, useMemo, useState } from 'react';
import Modal from '../common/Modal.jsx';
import ArchivoAdjunto from '../common/ArchivoAdjunto.jsx';
import { useToast } from '../common/Toast.jsx';
import useCargaArchivos from '../../hooks/useCargaArchivos.js';
import { cobrosService } from '../../services';
import { formatFecha, formatMonto, hoyISO } from '../../utils/formatters.js';
import { formatPorcentaje } from '../../utils/detraccion.js';

/**
 * Datos del abono que necesita el modal, a partir de un abono del detalle del
 * cobro (`pago.detraccion` lo calcula el backend). Las filas del control de
 * detracciones ya vienen con esta forma.
 */
export function abonoParaDetraccion(pago, cobro) {
  return {
    id_cobro: cobro.id,
    id_pago: pago.id,
    numero_abono: pago.numero_abono,
    fecha_abono: pago.fecha_pago,
    monto_abono: Number(pago.monto),
    porcentaje: pago.detraccion?.porcentaje,
    monto_detraccion: pago.detraccion?.monto ?? Number(pago.monto_detraccion || 0),
    pagado: pago.detraccion?.pagado ?? 0,
    pendiente: pago.detraccion?.pendiente ?? 0,
    moneda: cobro.moneda || 'PEN',
    cliente: cobro.cliente || null
  };
}

const FORM_VACIO = {
  monto: '', fecha_pago: '', numero_constancia: '', id_cuenta_bancaria: '',
  id_archivo_constancia: null, archivo: null, observaciones: ''
};

/**
 * Registrar o corregir un DEPÓSITO (pago) de la detracción de un abono. Lo usan
 * el detalle del cobro y el control de detracciones de Gestión de cobros.
 *
 * Props:
 *   open, onClose
 *   abono     — ver abonoParaDetraccion (id_cobro, id_pago, montos, moneda…)
 *   deposito  — depósito a corregir, o null para registrar uno nuevo
 *   cuentas   — cuentas bancarias activas; se sugiere la de tipo «Detracciones»
 *   onGuardado — tras guardar (el contenedor recarga)
 */
export default function PagoDetraccionModal({ open, onClose, abono, deposito = null, cuentas = [], onGuardado }) {
  const [form, setForm] = useState(FORM_VACIO);
  const [guardando, setGuardando] = useState(false);
  const carga = useCargaArchivos();
  const toast = useToast();
  const moneda = abono?.moneda || 'PEN';

  // Hasta cuánto puede valer este depósito: lo que falta (más lo que ya tenía
  // este depósito, si se corrige).
  const maximo = useMemo(() => {
    if (!abono) return 0;
    const base = Number(abono.pendiente || 0) + (deposito ? Number(deposito.monto || 0) : 0);
    return Math.round(base * 100) / 100;
  }, [abono, deposito]);

  // Cuentas de detracciones primero (la cuenta del Banco de la Nación).
  const cuentasOrdenadas = useMemo(() => [...cuentas].sort((a, b) =>
    (b.tipo_cuenta === 'Detracciones') - (a.tipo_cuenta === 'Detracciones')), [cuentas]);

  useEffect(() => {
    if (!open || !abono) return;
    carga.limpiar?.();
    if (deposito) {
      setForm({
        monto: Number(deposito.monto).toFixed(2),
        fecha_pago: String(deposito.fecha_pago || '').slice(0, 10),
        numero_constancia: deposito.numero_constancia || '',
        id_cuenta_bancaria: deposito.id_cuenta_bancaria ? String(deposito.id_cuenta_bancaria) : '',
        id_archivo_constancia: deposito.id_archivo_constancia || null,
        archivo: deposito.archivo || null,
        observaciones: deposito.observaciones || ''
      });
    } else {
      const cuentaDet = cuentas.find(c => c.tipo_cuenta === 'Detracciones' && (c.moneda || 'PEN') === 'PEN')
        || cuentas.find(c => c.tipo_cuenta === 'Detracciones');
      setForm({
        ...FORM_VACIO,
        monto: maximo > 0 ? maximo.toFixed(2) : '',
        fecha_pago: hoyISO(),
        id_cuenta_bancaria: cuentaDet ? String(cuentaDet.id) : ''
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, abono?.id_pago, deposito?.id]);

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const subirConstancia = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const r = await carga.subirUno(file, 'comprobantes');
      setForm(f => ({ ...f, id_archivo_constancia: r.id, archivo: r }));
      toast.success('Constancia cargada');
    } catch (err) {
      if (!err?.cancelado) toast.error('Error al subir');
    }
  };

  const guardar = async () => {
    if (guardando || !abono) return;
    const monto = Number(form.monto);
    if (!Number.isFinite(monto) || monto <= 0) return toast.error('Indica el monto depositado');
    if (Math.round(monto * 100) > Math.round(maximo * 100)) {
      return toast.error(`El depósito no puede superar lo que falta pagar de la detracción (${formatMonto(maximo, moneda)})`);
    }
    if (!form.fecha_pago) return toast.error('Indica la fecha del depósito');
    const payload = {
      monto,
      fecha_pago: form.fecha_pago,
      numero_constancia: form.numero_constancia.trim() || null,
      id_cuenta_bancaria: form.id_cuenta_bancaria ? Number(form.id_cuenta_bancaria) : null,
      id_archivo_constancia: form.id_archivo_constancia || null,
      observaciones: form.observaciones.trim() || null
    };
    setGuardando(true);
    try {
      if (deposito) {
        await cobrosService.editarPagoDetraccion(abono.id_cobro, abono.id_pago, deposito.id, payload);
        toast.success('Pago de detracción actualizado');
      } else {
        await cobrosService.registrarPagoDetraccion(abono.id_cobro, abono.id_pago, payload);
        toast.success(Math.round(monto * 100) === Math.round(maximo * 100) ? 'Detracción pagada' : 'Pago parcial de detracción registrado');
      }
      onGuardado?.();
      onClose();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Error al guardar el pago de la detracción');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal
      open={open && !!abono}
      onClose={() => !guardando && onClose()}
      title={deposito ? 'Corregir pago de detracción' : 'Registrar pago de detracción'}
      footer={<>
        <button type="button" className="btn-secondary" onClick={onClose} disabled={guardando}>Cancelar</button>
        <button type="button" className="btn-primary" onClick={guardar} disabled={guardando || carga.subiendo}>
          {guardando ? 'Guardando…' : deposito ? 'Guardar cambios' : 'Registrar pago'}
        </button>
      </>}
    >
      {abono && (
        <div className="space-y-4">
          <div className="rounded-md bg-slate-50 ring-1 ring-slate-200 px-3 py-2 text-xs text-slate-600 grid grid-cols-2 sm:grid-cols-4 gap-2">
            {abono.cliente?.nombre && (
              <div className="col-span-2 sm:col-span-4">
                <span className="text-slate-400">Cliente:</span> <span className="text-slate-800 font-medium">{abono.cliente.nombre}</span>
              </div>
            )}
            <Dato label={`Abono #${abono.numero_abono}`} value={formatMonto(abono.monto_abono, moneda)} sub={formatFecha(abono.fecha_abono)} />
            <Dato label={`Detracción ${formatPorcentaje(abono.porcentaje)}`} value={formatMonto(abono.monto_detraccion, moneda)} />
            <Dato label="Pagado" value={formatMonto(abono.pagado, moneda)} cls="text-emerald-700" />
            <Dato label="Falta pagar" value={formatMonto(abono.pendiente, moneda)} cls="text-rose-700" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label">Monto depositado *</label>
              <input type="number" step="0.01" min="0.01" className="input" value={form.monto} onChange={e => set('monto', e.target.value)} />
              <p className="text-[11px] text-slate-500 mt-1">
                Máximo {formatMonto(maximo, moneda)}. Puede ser parcial: lo que quede seguirá pendiente.
              </p>
            </div>
            <div>
              <label className="label">Fecha del depósito *</label>
              <input type="date" className="input" value={form.fecha_pago} onChange={e => set('fecha_pago', e.target.value)} />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label">N° de constancia / operación</label>
              <input className="input" maxLength={60} value={form.numero_constancia} onChange={e => set('numero_constancia', e.target.value)} placeholder="Constancia de depósito" />
            </div>
            <div>
              <label className="label">Cuenta</label>
              <select className="select" value={form.id_cuenta_bancaria} onChange={e => set('id_cuenta_bancaria', e.target.value)}>
                <option value="">— Sin cuenta —</option>
                {cuentasOrdenadas.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.nombre} · {c.banco} · {c.numero_cuenta}{c.tipo_cuenta === 'Detracciones' ? ' (Detracciones)' : ''}
                  </option>
                ))}
              </select>
              {!cuentas.some(c => c.tipo_cuenta === 'Detracciones') && (
                <p className="text-[11px] text-slate-500 mt-1">No hay una cuenta de tipo «Detracciones» registrada (Configuración → Cuentas bancarias).</p>
              )}
            </div>
          </div>
          <div>
            <label className="label">Constancia de depósito</label>
            <ArchivoAdjunto
              archivo={form.archivo}
              onChange={subirConstancia}
              onQuitar={() => setForm(f => ({ ...f, id_archivo_constancia: null, archivo: null }))}
              carga={carga}
            />
          </div>
          <div>
            <label className="label">Observaciones</label>
            <textarea className="textarea" rows="2" value={form.observaciones} onChange={e => set('observaciones', e.target.value)} />
          </div>
          {deposito && <p className="text-[11px] text-slate-500">El cambio queda registrado en la auditoría con los valores anteriores.</p>}
        </div>
      )}
    </Modal>
  );
}

function Dato({ label, value, sub, cls = '' }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-wider text-slate-400">{label}</div>
      <div className={`font-mono text-sm ${cls || 'text-slate-800'}`}>{value}</div>
      {sub && <div className="text-[10px] text-slate-400">{sub}</div>}
    </div>
  );
}
