import { useEffect, useState } from 'react';
import { empresasEmisorasService } from '../services';

/**
 * Catálogo del filtro «Empresa emisora» (Cotizaciones y Contabilidad): las
 * empresas activas y, al final, las eliminadas que aún figuran en alguna
 * cotización (sus filas siguen mostrándolas). Se pide en cada montaje: las
 * empresas se editan en Configuración durante la sesión.
 *
 * @returns {{id:number, razon_social:string, ruc:string, estado:number}[]}
 *          (arreglo vacío mientras carga o si la petición falla)
 */
export function useEmpresasEmisorasFiltro() {
  const [empresas, setEmpresas] = useState([]);
  useEffect(() => {
    let vivo = true;
    empresasEmisorasService.list({ incluir_eliminadas: 1 })
      .then(lista => { if (vivo) setEmpresas(Array.isArray(lista) ? lista : []); })
      .catch(() => { /* sin catálogo: el selector queda deshabilitado */ });
    return () => { vivo = false; };
  }, []);
  return empresas;
}
