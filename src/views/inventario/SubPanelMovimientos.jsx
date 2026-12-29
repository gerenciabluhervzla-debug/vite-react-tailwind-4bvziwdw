import React, { useState, useMemo, useEffect, lazy, Suspense } from 'react';
import {
  PlusCircle,
  ArrowRightLeft,
  FileText,
  CheckCircle,
  AlertTriangle,
  Trash2,
  Settings2,
  Edit,
  Search,
  Calendar,
  ChevronLeft,
  ChevronRight,
  DownloadCloud,
  Loader2,
  MessageSquare,
  PackageCheck,
  TrendingUp,
  TrendingDown,
  Clock,
  Camera,
  X,
  FileSpreadsheet,
  Printer
} from 'lucide-react';
import {
  doc,
  writeBatch,
  increment,
  collection,
  getDocs,
  query,
  where,
  orderBy,
  limit
} from 'firebase/firestore';
import { ROLES, BRAND_LOGO } from '../../config/constants';
import { URL_GOOGLE_SCRIPT } from '../../config/firebase';
import { compressImage } from '../../utils/image';
import { normalizeSearchText } from '../../utils/cotizacion';
import {
  MOVIMIENTOS_POR_PAGINA,
  getMetaMovimiento,
  etiquetaAlmacen,
  calcularReversionEliminarMovimiento,
  construirUpdatesFirestoreStock,
  describirReversionStock,
  calcularFaltantesFactura
} from '../../utils/movimientos';

const ModalCrearMovimiento = lazy(() => import('./ModalCrearMovimiento'));
const ModalEditarMovimiento = lazy(() => import('./ModalEditarMovimiento'));

function getCaracasDateISO(offsetDias = 0) {
  const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Caracas' }));
  if (offsetDias !== 0) d.setDate(d.getDate() + offsetDias);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getCaracasMonthStartISO() {
  const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Caracas' }));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

export default function SubPanelMovimientos({
  movimientos = [],
  stock,
  db,
  appId,
  loggear,
  perfil,
  catalogo,
  dialogs
}) {
  const [modalCrear, setModalCrear] = useState(null); // { tipo, direccionTransferencia }
  const [movimientoAEditar, setMovimientoAEditar] = useState(null);
  const [modalFaltante, setModalFaltante] = useState(null); // { mov, cantidades, nota, fotoUrl, subiendo, guardando }

  // Filtros y paginación
  const hoyISO = useMemo(() => getCaracasDateISO(0), []);
  const hace7DiasISO = useMemo(() => getCaracasDateISO(-6), []);
  const [fechaInicio, setFechaInicio] = useState(hace7DiasISO);
  const [fechaFin, setFechaFin] = useState(hoyISO);
  const [filtroTipo, setFiltroTipo] = useState('TODOS');
  const [filtroEstatus, setFiltroEstatus] = useState('TODOS');
  const [busqueda, setBusqueda] = useState('');
  const [paginaActual, setPaginaActual] = useState(1);

  // Carga histórica bajo demanda desde Firebase
  const [movimientosHistoricos, setMovimientosHistoricos] = useState([]);
  const [cargandoRango, setCargandoRango] = useState(false);

  const rol = perfil?.role;
  const esAdmin = rol === ROLES.ADMIN;
  const esDespacho = rol === ROLES.DESPACHO;
  const esAdministracion = rol === ROLES.ADMINISTRACION;

  const puedeHacerIngreso = esAdmin || esDespacho;
  const puedeTransferirARecepcion = esAdmin || esDespacho;
  const puedeTransferirAEnvios = esAdmin || esAdministracion;
  const puedeHacerSalida = esAdmin || esDespacho || esAdministracion;

  const puedeAprobarEnRecepcion = esAdmin || esAdministracion;
  const puedeCertificarEnEnvios = esAdmin || esDespacho;

  const uploadToken = import.meta.env.VITE_UPLOAD_TOKEN || 'BLUHER_SECURE_TOKEN_2026';

  // Unificar movimientos en tiempo real + rango histórico cargado
  const movimientosCombinados = useMemo(() => {
    const map = new Map();
    movimientos.forEach((m) => map.set(m.id, m));
    movimientosHistoricos.forEach((m) => {
      if (!map.has(m.id)) map.set(m.id, m);
    });
    return Array.from(map.values()).sort((a, b) => (b.fechaCreacion || 0) - (a.fechaCreacion || 0));
  }, [movimientos, movimientosHistoricos]);

  const actualizarMovimientoLocal = (id, patch) => {
    setMovimientosHistoricos((prev) =>
      prev.map((x) => (x.id === id ? { ...x, ...patch } : x))
    );
  };

  const cargarRangoFirebase = async () => {
    if (!db || !appId || !fechaInicio || !fechaFin || cargandoRango) return;
    setCargandoRango(true);
    try {
      const tsInicio = new Date(`${fechaInicio}T00:00:00-04:00`).getTime();
      const tsFin = new Date(`${fechaFin}T23:59:59-04:00`).getTime();

      const snap = await getDocs(
        query(
          collection(db, 'artifacts', appId, 'public', 'data', 'movimientos'),
          where('fechaCreacion', '>=', tsInicio),
          where('fechaCreacion', '<=', tsFin),
          orderBy('fechaCreacion', 'desc'),
          limit(400)
        )
      );
      const encontrados = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      setMovimientosHistoricos((prev) => {
        const map = new Map();
        prev.forEach((x) => map.set(x.id, x));
        encontrados.forEach((x) => map.set(x.id, x));
        return Array.from(map.values());
      });
      dialogs.alert(
        encontrados.length > 0
          ? `Se cargaron ${encontrados.length} movimiento(s) de Firebase para el rango seleccionado.`
          : 'No se encontraron movimientos registrados en ese rango de fechas.',
        'Consulta de Historial'
      );
    } catch (err) {
      console.error('Error cargando movimientos por rango:', err);
      dialogs.alert('Error al consultar movimientos en Firebase.', 'Error');
    } finally {
      setCargandoRango(false);
    }
  };

  // Filtrado completo
  const movimientosFiltrados = useMemo(() => {
    const tsInicio = fechaInicio ? new Date(`${fechaInicio}T00:00:00-04:00`).getTime() : 0;
    const tsFin = fechaFin ? new Date(`${fechaFin}T23:59:59-04:00`).getTime() : Infinity;
    const termNorm = normalizeSearchText(busqueda);

    return movimientosCombinados.filter((m) => {
      const ts = m.fechaCreacion || 0;
      if (fechaInicio && ts < tsInicio) return false;
      if (fechaFin && ts > tsFin) return false;

      const meta = getMetaMovimiento(m);

      if (filtroTipo === 'INGRESO' && !meta.esIngreso) return false;
      if (filtroTipo === 'SALIDA' && !meta.esSalida) return false;
      if (filtroTipo === 'ENVIOS_A_RECEPCION' && meta.direccionTransferencia !== 'ENVIOS_A_RECEPCION') return false;
      if (filtroTipo === 'RECEPCION_A_ENVIOS' && meta.direccionTransferencia !== 'RECEPCION_A_ENVIOS') return false;

      if (filtroEstatus === 'PENDIENTE' && meta.esCompletado) return false;
      if (filtroEstatus === 'COMPLETADO' && !meta.esCompletado) return false;
      if (filtroEstatus === 'INCOMPLETA' && !(meta.esIngreso && m.estadoRecepcion === 'INCOMPLETA')) return false;

      if (termNorm) {
        const itemsObj = m.items || m.carritoObj || {};
        const textoProductos = Object.keys(itemsObj).join(' ');
        const haystack = normalizeSearchText(
          `${m.creadoPor || ''} ${m.aprobadoPor || ''} ${m.nota || ''} ${m.motivoSalida || ''} ${m.numeroFactura || ''} ${m.proveedorFactura || ''} ${m.tipo || ''} ${m.origen || ''} ${m.destino || ''} ${textoProductos}`
        );
        if (!haystack.includes(termNorm)) return false;
      }

      return true;
    });
  }, [movimientosCombinados, fechaInicio, fechaFin, filtroTipo, filtroEstatus, busqueda]);

  // KPIs rápidos sobre el filtro actual
  const resumenKPIs = useMemo(() => {
    let ingresosCount = 0;
    let ingresosUds = 0;
    let ingresosIncompletos = 0;
    let traspasosEnvRec = 0;
    let traspasosRecEnv = 0;
    let salidasCount = 0;
    let salidasUds = 0;
    let pendientesCount = 0;

    movimientosFiltrados.forEach((m) => {
      const meta = getMetaMovimiento(m);
      const itemsObj = m.items || m.carritoObj || {};
      const uds = Object.values(itemsObj).reduce((a, b) => a + (Number(b) || 0), 0);

      if (!meta.esCompletado) pendientesCount++;
      if (meta.esIngreso) {
        ingresosCount++;
        ingresosUds += uds;
        if (m.estadoRecepcion === 'INCOMPLETA') ingresosIncompletos++;
      } else if (meta.esSalida) {
        salidasCount++;
        salidasUds += uds;
      } else if (meta.esTransferencia) {
        if (meta.direccionTransferencia === 'RECEPCION_A_ENVIOS') traspasosRecEnv++;
        else traspasosEnvRec++;
      }
    });

    return {
      ingresosCount,
      ingresosUds,
      ingresosIncompletos,
      traspasosEnvRec,
      traspasosRecEnv,
      salidasCount,
      salidasUds,
      pendientesCount
    };
  }, [movimientosFiltrados]);

  const exportarExcelMovimientos = async () => {
    if (movimientosFiltrados.length === 0) {
      return dialogs?.alert?.('No hay movimientos en el rango/filtro actual para exportar.', 'Sin Datos');
    }
    try {
      const { generarHtmlExcelMovimientos, descargarArchivoExcel } = await import('../../utils/movimientosExport');
      const html = generarHtmlExcelMovimientos({
        movimientos: movimientosFiltrados,
        resumen: resumenKPIs,
        filtros: { fechaInicio, fechaFin, filtroTipo, filtroEstatus, busqueda }
      });
      descargarArchivoExcel(
        html,
        `Movimientos_Inventario_${fechaInicio || 'inicio'}_a_${fechaFin || 'hoy'}.xls`
      );
      if (typeof loggear === 'function') {
        loggear('EXPORT_MOVIMIENTOS_EXCEL', `${perfil?.nombre || 'Usuario'} exportó ${movimientosFiltrados.length} movimientos a Excel.`);
      }
    } catch (err) {
      console.error('Error exportando movimientos a Excel:', err);
      dialogs?.alert?.('Ocurrió un error al generar el archivo Excel.', 'Error');
    }
  };

  const exportarPdfMovimientos = async () => {
    if (movimientosFiltrados.length === 0) {
      return dialogs?.alert?.('No hay movimientos en el rango/filtro actual para exportar.', 'Sin Datos');
    }
    try {
      const { generarHtmlPdfMovimientos, abrirVentanaPdf } = await import('../../utils/movimientosExport');
      const html = generarHtmlPdfMovimientos({
        movimientos: movimientosFiltrados,
        resumen: resumenKPIs,
        filtros: { fechaInicio, fechaFin, filtroTipo, filtroEstatus, busqueda },
        logoUrl: BRAND_LOGO
      });
      const abierto = abrirVentanaPdf(html, dialogs);
      if (abierto && typeof loggear === 'function') {
        loggear('EXPORT_MOVIMIENTOS_PDF', `${perfil?.nombre || 'Usuario'} generó PDF de ${movimientosFiltrados.length} movimientos.`);
      }
    } catch (err) {
      console.error('Error generando PDF de movimientos:', err);
      dialogs?.alert?.('Ocurrió un error al generar el reporte PDF.', 'Error');
    }
  };

  useEffect(() => {
    setPaginaActual(1);
  }, [fechaInicio, fechaFin, filtroTipo, filtroEstatus, busqueda]);

  const totalPaginas = Math.max(1, Math.ceil(movimientosFiltrados.length / MOVIMIENTOS_POR_PAGINA));
  const paginaSegura = Math.min(paginaActual, totalPaginas);
  const indiceInicio = (paginaSegura - 1) * MOVIMIENTOS_POR_PAGINA;
  const indiceFin = Math.min(indiceInicio + MOVIMIENTOS_POR_PAGINA, movimientosFiltrados.length);

  const movimientosPaginados = useMemo(
    () => movimientosFiltrados.slice(indiceInicio, indiceInicio + MOVIMIENTOS_POR_PAGINA),
    [movimientosFiltrados, indiceInicio]
  );

  const paginasVisibles = useMemo(() => {
    if (totalPaginas <= 7) return Array.from({ length: totalPaginas }, (_, i) => i + 1);
    const set = new Set([1, totalPaginas, paginaSegura, paginaSegura - 1, paginaSegura + 1]);
    return Array.from(set)
      .filter((n) => n >= 1 && n <= totalPaginas)
      .sort((a, b) => a - b);
  }, [totalPaginas, paginaSegura]);

  // --- APROBAR TRASPASO (BIDIRECCIONAL) ---
  const aprobarTransferencia = async (mov) => {
    const meta = getMetaMovimiento(mov);
    const destinoKey = meta.destinoKey || 'recepcion';
    const nombreDestino = etiquetaAlmacen(destinoKey);

    dialogs.confirm(
      `¿Confirmas que recibiste físicamente estas cantidades exactas en el Almacén de ${nombreDestino}?`,
      async () => {
        try {
          const batch = writeBatch(db);
          const stockRef = doc(db, 'artifacts', appId, 'public', 'data', 'inventario', 'stock');
          const movRef = doc(db, 'artifacts', appId, 'public', 'data', 'movimientos', mov.id);

          const updates = {};
          Object.entries(mov.items || {}).forEach(([key, qty]) => {
            const cant = Number(qty) || 0;
            if (cant > 0) updates[key] = { [destinoKey]: increment(cant) };
          });

          if (Object.keys(updates).length > 0) {
            batch.set(stockRef, updates, { merge: true });
          }

          const patchAprob = {
            status: 'COMPLETADO',
            fechaAprobacion: Date.now(),
            aprobadoPor: perfil.nombre
          };
          batch.update(movRef, patchAprob);

          await batch.commit();
          actualizarMovimientoLocal(mov.id, patchAprob);

          loggear(
            'TRANSFERENCIA_APROBADA',
            `${nombreDestino} certificó llegada de traspaso (${etiquetaAlmacen(meta.origenKey)} → ${nombreDestino}) enviado por ${mov.creadoPor}`
          );
        } catch (e) {
          console.error(e);
          dialogs.alert('Error al aprobar el traspaso.', 'Error');
        }
      },
      `Certificar Llegada en ${nombreDestino}`
    );
  };

  // --- APROBAR SALIDA (DAÑOS / MERMA) ---
  const aprobarSalida = async (mov) => {
    const meta = getMetaMovimiento(mov);
    const origenKey = meta.origenKey || 'envios';
    dialogs.confirm(
      `¿Confirmas que deseas aprobar esta SALIDA (${mov.motivoSalida || 'Daños/Merma'}) del almacén de ${etiquetaAlmacen(origenKey)}?\n\nLas cantidades se descontarán del inventario.`,
      async () => {
        try {
          const batch = writeBatch(db);
          const stockRef = doc(db, 'artifacts', appId, 'public', 'data', 'inventario', 'stock');
          const movRef = doc(db, 'artifacts', appId, 'public', 'data', 'movimientos', mov.id);

          const updates = {};
          Object.entries(mov.items || {}).forEach(([key, qty]) => {
            const cant = Number(qty) || 0;
            if (cant > 0) updates[key] = { [origenKey]: increment(-cant) };
          });

          if (Object.keys(updates).length > 0) {
            batch.set(stockRef, updates, { merge: true });
          }

          const patchAprob = {
            status: 'COMPLETADO',
            fechaAprobacion: Date.now(),
            aprobadoPor: perfil.nombre
          };
          batch.update(movRef, patchAprob);

          await batch.commit();
          actualizarMovimientoLocal(mov.id, patchAprob);

          loggear(
            'SALIDA_APROBADA',
            `Admin aprobó salida [${mov.motivoSalida || 'Daños/Merma'}] de ${etiquetaAlmacen(origenKey)} registrada por ${mov.creadoPor}`
          );
        } catch (e) {
          console.error(e);
          dialogs.alert('Error al aprobar la salida.', 'Error');
        }
      },
      'Aprobar Salida de Inventario'
    );
  };

  // --- ELIMINAR MOVIMIENTO CON REVERSIÓN AUTOMÁTICA DE STOCK (SOLO ADMIN) ---
  const eliminarMovimiento = (mov) => {
    const avisoReversion = describirReversionStock(mov);
    dialogs.confirm(
      `⚠️ ELIMINAR Y REVERSAR INVENTARIO\n\nEstás por eliminar este registro de ${mov.tipo} creado por ${mov.creadoPor}.\n\n${avisoReversion}\n\n¿Deseas continuar?`,
      async () => {
        try {
          const batch = writeBatch(db);
          const movRef = doc(db, 'artifacts', appId, 'public', 'data', 'movimientos', mov.id);
          const reversion = calcularReversionEliminarMovimiento(mov);
          const stockUpdates = construirUpdatesFirestoreStock(reversion, increment);

          if (Object.keys(stockUpdates).length > 0) {
            const stockRef = doc(db, 'artifacts', appId, 'public', 'data', 'inventario', 'stock');
            batch.set(stockRef, stockUpdates, { merge: true });
          }

          batch.delete(movRef);
          await batch.commit();

          setMovimientosHistoricos((prev) => prev.filter((x) => x.id !== mov.id));
          loggear(
            'MOVIMIENTO_ELIMINADO_REVERSADO',
            `Admin eliminó ${mov.tipo} (${mov.status}) del ${new Date(mov.fechaCreacion).toLocaleDateString('es-VE')} y revirtió el stock.`
          );
          dialogs.alert('Operación eliminada y stock revertido correctamente al estado anterior.', 'Reversión Exitosa');
        } catch (e) {
          console.error(e);
          dialogs.alert('Error al eliminar y revertir el movimiento.', 'Error');
        }
      },
      'Eliminar y Reversar Stock'
    );
  };

  // --- COMPLETAR FALTANTE DE FACTURA EN UN INGRESO INCOMPLETO ---
  const abrirModalCompletarFaltante = (mov) => {
    const faltantes = calcularFaltantesFactura(mov.facturaDetalle || []);
    const cantidadesIniciales = {};
    faltantes.forEach((f) => {
      cantidadesIniciales[f.index] = f.faltante;
    });
    setModalFaltante({
      mov,
      faltantes,
      cantidades: cantidadesIniciales,
      nota: '',
      fotoUrl: '',
      subiendo: false,
      guardando: false
    });
  };

  const subirFotoFaltante = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !URL_GOOGLE_SCRIPT) return;
    e.target.value = '';
    setModalFaltante((prev) => (prev ? { ...prev, subiendo: true } : prev));
    try {
      const base64Data = await compressImage(file, 900, 0.75);
      const res = await fetch(URL_GOOGLE_SCRIPT, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          tokenSecreto: uploadToken,
          fileName: `FaltanteIngreso_${Date.now()}.jpg`,
          mimeType: 'image/jpeg',
          data: base64Data
        })
      });
      const data = await res.json();
      if (data.url) {
        setModalFaltante((prev) => (prev ? { ...prev, fotoUrl: data.url, subiendo: false } : prev));
      } else {
        throw new Error('URL inválida');
      }
    } catch (err) {
      console.error(err);
      dialogs.alert('Error subiendo la foto de soporte.', 'Error');
      setModalFaltante((prev) => (prev ? { ...prev, subiendo: false } : prev));
    }
  };

  const confirmarCompletarFaltante = async () => {
    if (!modalFaltante || modalFaltante.guardando) return;
    const { mov, faltantes, cantidades, nota, fotoUrl } = modalFaltante;

    const itemsRecibidosAhora = {};
    const nuevoDetalle = (mov.facturaDetalle || []).map((d) => ({ ...d }));
    let totalAhora = 0;

    if (faltantes.length > 0) {
      faltantes.forEach((f) => {
        const cant = Math.max(0, Math.min(f.faltante, Math.floor(Number(cantidades[f.index]) || 0)));
        if (cant > 0) {
          totalAhora += cant;
          itemsRecibidosAhora[f.llaveCatalogo] = (itemsRecibidosAhora[f.llaveCatalogo] || 0) + cant;
          nuevoDetalle[f.index] = {
            ...nuevoDetalle[f.index],
            cantidadRecibida: (Number(nuevoDetalle[f.index].cantidadRecibida) || 0) + cant
          };
        }
      });
    }

    // Caso de ingreso marcado INCOMPLETA manualmente sin tabla de factura
    if (faltantes.length === 0) {
      setModalFaltante((prev) => (prev ? { ...prev, guardando: true } : prev));
      try {
        const batch = writeBatch(db);
        const movRef = doc(db, 'artifacts', appId, 'public', 'data', 'movimientos', mov.id);
        const nuevasFotos = fotoUrl ? [...(mov.fotos || []), fotoUrl] : mov.fotos || [];
        const patchManual = {
          estadoRecepcion: 'COMPLETA',
          fotos: nuevasFotos,
          entregasFaltantes: [
            ...(mov.entregasFaltantes || []),
            {
              fecha: Date.now(),
              recibidoPor: perfil.nombre,
              nota: nota.trim() || 'Marcado como completado.',
              foto: fotoUrl || ''
            }
          ]
        };
        batch.update(movRef, patchManual);
        await batch.commit();
        actualizarMovimientoLocal(mov.id, patchManual);
        loggear('INGRESO_FALTANTE_COMPLETADO', `${perfil.nombre} marcó como completo el ingreso ${mov.numeroFactura || mov.id}`);
        dialogs.alert('El ingreso fue actualizado a estado COMPLETO.', 'Actualizado');
        setModalFaltante(null);
      } catch (err) {
        console.error(err);
        dialogs.alert('Error actualizando el ingreso.', 'Error');
        setModalFaltante((prev) => (prev ? { ...prev, guardando: false } : prev));
      }
      return;
    }

    if (totalAhora <= 0) {
      return dialogs.alert('Ingresa al menos 1 unidad recibida para registrar la llegada del faltante.', 'Sin Cantidades');
    }

    setModalFaltante((prev) => (prev ? { ...prev, guardando: true } : prev));
    try {
      const meta = getMetaMovimiento(mov);
      const destinoKey = meta.destinoKey || 'envios';

      const itemsCombinados = { ...(mov.items || {}) };
      const stockUpdates = {};
      Object.entries(itemsRecibidosAhora).forEach(([key, qty]) => {
        itemsCombinados[key] = (Number(itemsCombinados[key]) || 0) + qty;
        stockUpdates[key] = { [destinoKey]: increment(qty) };
      });

      const faltantesRestantes = calcularFaltantesFactura(nuevoDetalle);
      const nuevoEstadoRecepcion = faltantesRestantes.length === 0 ? 'COMPLETA' : 'INCOMPLETA';
      const nuevasFotos = fotoUrl ? [...(mov.fotos || []), fotoUrl] : mov.fotos || [];

      const batch = writeBatch(db);
      const stockRef = doc(db, 'artifacts', appId, 'public', 'data', 'inventario', 'stock');
      const movRef = doc(db, 'artifacts', appId, 'public', 'data', 'movimientos', mov.id);

      batch.set(stockRef, stockUpdates, { merge: true });
      const patchFaltante = {
        items: itemsCombinados,
        facturaDetalle: nuevoDetalle,
        estadoRecepcion: nuevoEstadoRecepcion,
        fotos: nuevasFotos,
        entregasFaltantes: [
          ...(mov.entregasFaltantes || []),
          {
            fecha: Date.now(),
            recibidoPor: perfil.nombre,
            items: itemsRecibidosAhora,
            nota: nota.trim(),
            foto: fotoUrl || ''
          }
        ]
      };
      batch.update(movRef, patchFaltante);

      await batch.commit();
      actualizarMovimientoLocal(mov.id, patchFaltante);
      loggear(
        'INGRESO_FALTANTE_COMPLETADO',
        `${perfil.nombre} recibió ${totalAhora} uds faltantes del ingreso ${mov.numeroFactura || mov.id} (${nuevoEstadoRecepcion})`
      );
      dialogs.alert(
        nuevoEstadoRecepcion === 'COMPLETA'
          ? `¡Listo! Se sumaron ${totalAhora} uds a ${etiquetaAlmacen(destinoKey)} y la factura quedó COMPLETA.`
          : `Se sumaron ${totalAhora} uds a ${etiquetaAlmacen(destinoKey)}. Aún quedan faltantes pendientes en esta factura.`,
        'Faltante Registrado'
      );
      setModalFaltante(null);
    } catch (err) {
      console.error(err);
      dialogs.alert('Error registrando la llegada del faltante.', 'Error');
      setModalFaltante((prev) => (prev ? { ...prev, guardando: false } : prev));
    }
  };

  const mostrarAyudaAjuste = () => {
    dialogs.alert(
      "Para iniciar el lunes con los números correctos, ve a la pestaña 'Control Stock (Hoy)'.\n\nAllí, en la última columna ('Stock Envíos' o 'Stock Recepción'), puedes hacer clic directo en el número y escribir la cantidad real física. El sistema guardará el ajuste automáticamente.",
      'Ajuste Rápido de Inventario'
    );
  };

  return (
    <div className="animate-in fade-in space-y-6">
      {/* BARRA DE ACCIONES PRINCIPALES */}
      <div className="flex flex-wrap gap-3 items-center">
        {puedeHacerIngreso && (
          <button
            onClick={() => setModalCrear({ tipo: 'INGRESO' })}
            className="bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs uppercase tracking-wider py-3 px-5 rounded-xl shadow-md flex items-center gap-2 transition-all hover:-translate-y-0.5"
          >
            <PlusCircle size={17} /> Cargar Ingreso
          </button>
        )}
        {puedeTransferirARecepcion && (
          <button
            onClick={() =>
              setModalCrear({ tipo: 'TRANSFERENCIA', direccionTransferencia: 'ENVIOS_A_RECEPCION' })
            }
            className="bg-purple-600 hover:bg-purple-700 text-white font-black text-xs uppercase tracking-wider py-3 px-5 rounded-xl shadow-md flex items-center gap-2 transition-all hover:-translate-y-0.5"
          >
            <ArrowRightLeft size={17} /> Envíos → Recepción
          </button>
        )}
        {puedeTransferirAEnvios && (
          <button
            onClick={() =>
              setModalCrear({ tipo: 'TRANSFERENCIA', direccionTransferencia: 'RECEPCION_A_ENVIOS' })
            }
            className="bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs uppercase tracking-wider py-3 px-5 rounded-xl shadow-md flex items-center gap-2 transition-all hover:-translate-y-0.5"
          >
            <ArrowRightLeft size={17} /> Recepción → Envíos
          </button>
        )}
        {puedeHacerSalida && (
          <button
            onClick={() => setModalCrear({ tipo: 'SALIDA' })}
            className="bg-red-600 hover:bg-red-700 text-white font-black text-xs uppercase tracking-wider py-3 px-5 rounded-xl shadow-md flex items-center gap-2 transition-all hover:-translate-y-0.5"
          >
            <AlertTriangle size={17} /> Salida (Daños / Merma)
          </button>
        )}

        {esAdmin && (
          <button
            onClick={mostrarAyudaAjuste}
            className="ml-auto bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs uppercase tracking-wider py-3 px-5 rounded-xl shadow-md flex items-center gap-2 transition-all hover:-translate-y-0.5"
          >
            <Settings2 size={16} /> Ajuste de Lunes
          </button>
        )}
      </div>

      {/* RESUMEN RÁPIDO (KPIs DEL RANGO FILTRADO) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setFiltroTipo(filtroTipo === 'INGRESO' ? 'TODOS' : 'INGRESO')}
          className={`text-left p-4 rounded-2xl border-2 transition-all ${
            filtroTipo === 'INGRESO'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500 shadow-sm'
              : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:border-emerald-300'
          }`}
        >
          <div className="text-[10px] font-black uppercase tracking-widest text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
            <TrendingUp size={13} /> Ingresos (+)
          </div>
          <div className="text-2xl font-black text-slate-800 dark:text-white mt-1">
            {resumenKPIs.ingresosCount}{' '}
            <span className="text-xs font-bold text-emerald-600">({resumenKPIs.ingresosUds} uds)</span>
          </div>
          {resumenKPIs.ingresosIncompletos > 0 && (
            <div className="text-[10px] font-black text-amber-600 mt-1">
              ⚠️ {resumenKPIs.ingresosIncompletos} incompleto(s)
            </div>
          )}
        </button>

        <button
          type="button"
          onClick={() =>
            setFiltroTipo(
              filtroTipo === 'ENVIOS_A_RECEPCION'
                ? 'RECEPCION_A_ENVIOS'
                : filtroTipo === 'RECEPCION_A_ENVIOS'
                  ? 'TODOS'
                  : 'ENVIOS_A_RECEPCION'
            )
          }
          className={`text-left p-4 rounded-2xl border-2 transition-all ${
            ['ENVIOS_A_RECEPCION', 'RECEPCION_A_ENVIOS'].includes(filtroTipo)
              ? 'bg-purple-50 dark:bg-purple-950/40 border-purple-500 shadow-sm'
              : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:border-purple-300'
          }`}
        >
          <div className="text-[10px] font-black uppercase tracking-widest text-purple-600 dark:text-purple-400 flex items-center gap-1">
            <ArrowRightLeft size={13} /> Traspasos
          </div>
          <div className="text-2xl font-black text-slate-800 dark:text-white mt-1">
            {resumenKPIs.traspasosEnvRec + resumenKPIs.traspasosRecEnv}
          </div>
          <div className="text-[10px] font-bold text-slate-500 mt-1">
            Env→Rec: {resumenKPIs.traspasosEnvRec} · Rec→Env: {resumenKPIs.traspasosRecEnv}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setFiltroTipo(filtroTipo === 'SALIDA' ? 'TODOS' : 'SALIDA')}
          className={`text-left p-4 rounded-2xl border-2 transition-all ${
            filtroTipo === 'SALIDA'
              ? 'bg-red-50 dark:bg-red-950/40 border-red-500 shadow-sm'
              : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:border-red-300'
          }`}
        >
          <div className="text-[10px] font-black uppercase tracking-widest text-red-600 dark:text-red-400 flex items-center gap-1">
            <TrendingDown size={13} /> Salidas / Daños (-)
          </div>
          <div className="text-2xl font-black text-slate-800 dark:text-white mt-1">
            {resumenKPIs.salidasCount}{' '}
            <span className="text-xs font-bold text-red-600">({resumenKPIs.salidasUds} uds)</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setFiltroEstatus(filtroEstatus === 'PENDIENTE' ? 'TODOS' : 'PENDIENTE')}
          className={`text-left p-4 rounded-2xl border-2 transition-all ${
            filtroEstatus === 'PENDIENTE'
              ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-500 shadow-sm'
              : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:border-amber-300'
          }`}
        >
          <div className="text-[10px] font-black uppercase tracking-widest text-amber-600 dark:text-amber-400 flex items-center gap-1">
            <Clock size={13} /> Pendientes
          </div>
          <div className="text-2xl font-black text-slate-800 dark:text-white mt-1">
            {resumenKPIs.pendientesCount}
          </div>
          <div className="text-[10px] font-bold text-slate-500 mt-1">
            {resumenKPIs.pendientesCount > 0 ? 'Clic para revisar' : 'Todo al día'}
          </div>
        </button>
      </div>

      {/* PANEL DE FILTROS POR FECHA, TIPO, ESTATUS Y BÚSQUEDA */}
      <div className="bg-slate-50 dark:bg-slate-900/50 p-4 md:p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-slate-600 dark:text-slate-300">
            <Calendar size={15} className="text-sky-600" /> Filtrar Historial de Operaciones
          </div>

          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => {
                setFechaInicio(hoyISO);
                setFechaFin(hoyISO);
              }}
              className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:border-sky-400"
            >
              Hoy
            </button>
            <button
              type="button"
              onClick={() => {
                setFechaInicio(hace7DiasISO);
                setFechaFin(hoyISO);
              }}
              className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:border-sky-400"
            >
              Últimos 7 días
            </button>
            <button
              type="button"
              onClick={() => {
                setFechaInicio(getCaracasMonthStartISO());
                setFechaFin(hoyISO);
              }}
              className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:border-sky-400"
            >
              Mes actual
            </button>
            <button
              type="button"
              onClick={() => {
                setFechaInicio('');
                setFechaFin('');
              }}
              className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:border-sky-400"
            >
              Todo cargado
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-2">
            <label className="text-[10px] font-black uppercase text-slate-500 ml-1 block mb-1">Desde</label>
            <input
              type="date"
              value={fechaInicio}
              onChange={(e) => setFechaInicio(e.target.value)}
              className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold outline-none focus:border-sky-500"
            />
          </div>
          <div className="md:col-span-2">
            <label className="text-[10px] font-black uppercase text-slate-500 ml-1 block mb-1">Hasta</label>
            <input
              type="date"
              value={fechaFin}
              onChange={(e) => setFechaFin(e.target.value)}
              className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold outline-none focus:border-sky-500"
            />
          </div>
          <div className="md:col-span-2">
            <label className="text-[10px] font-black uppercase text-slate-500 ml-1 block mb-1">Tipo</label>
            <select
              value={filtroTipo}
              onChange={(e) => setFiltroTipo(e.target.value)}
              className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold outline-none focus:border-sky-500"
            >
              <option value="TODOS">Todos los tipos</option>
              <option value="INGRESO">Ingresos (+)</option>
              <option value="ENVIOS_A_RECEPCION">Envíos → Recepción</option>
              <option value="RECEPCION_A_ENVIOS">Recepción → Envíos</option>
              <option value="SALIDA">Salidas / Daños (-)</option>
            </select>
          </div>
          <div className="md:col-span-2">
            <label className="text-[10px] font-black uppercase text-slate-500 ml-1 block mb-1">Estatus</label>
            <select
              value={filtroEstatus}
              onChange={(e) => setFiltroEstatus(e.target.value)}
              className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold outline-none focus:border-sky-500"
            >
              <option value="TODOS">Todos</option>
              <option value="PENDIENTE">Pendientes</option>
              <option value="COMPLETADO">Completados</option>
              <option value="INCOMPLETA">Facturas Incompletas</option>
            </select>
          </div>
          <div className="md:col-span-2">
            <label className="text-[10px] font-black uppercase text-slate-500 ml-1 block mb-1">Buscar</label>
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                placeholder="Producto, nota, fact..."
                className="w-full pl-8 pr-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold outline-none focus:border-sky-500"
              />
            </div>
          </div>
          <div className="md:col-span-2">
            <button
              type="button"
              onClick={cargarRangoFirebase}
              disabled={cargandoRango || !fechaInicio || !fechaFin}
              className="w-full py-2.5 px-3 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white font-black text-[11px] uppercase tracking-wider flex items-center justify-center gap-1.5 shadow-sm transition-colors"
              title="Cargar movimientos más antiguos de Firebase para el rango de fechas elegido"
            >
              {cargandoRango ? <Loader2 size={14} className="animate-spin" /> : <DownloadCloud size={14} />}
              {cargandoRango ? 'Cargando...' : 'Cargar Rango'}
            </button>
          </div>
        </div>
      </div>

      {/* ENCABEZADO DE RESULTADOS + EXPORTACIÓN */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h3 className="font-black text-slate-800 dark:text-slate-100 text-base md:text-lg">
            Historial de Operaciones ({movimientosFiltrados.length})
          </h3>
          {movimientosFiltrados.length > 0 && (
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
              Mostrando {indiceInicio + 1}–{indiceFin} de {movimientosFiltrados.length} (20 por página)
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={exportarExcelMovimientos}
            disabled={movimientosFiltrados.length === 0}
            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white font-black text-xs flex items-center gap-1.5 shadow-sm transition-colors"
            title="Descargar Excel estilizado con todos los movimientos filtrados"
          >
            <FileSpreadsheet size={15} /> Exportar Excel
          </button>
          <button
            type="button"
            onClick={exportarPdfMovimientos}
            disabled={movimientosFiltrados.length === 0}
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 dark:bg-sky-700 dark:hover:bg-sky-600 disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white font-black text-xs flex items-center gap-1.5 shadow-sm transition-colors"
            title="Abrir vista estilizada lista para guardar o imprimir como PDF"
          >
            <Printer size={15} /> Exportar PDF
          </button>
        </div>
      </div>

      {/* LISTADO ORGANIZADO EN TARJETAS CLARAS */}
      {movimientosPaginados.length === 0 ? (
        <div className="p-12 text-center text-slate-400 font-bold border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-3xl">
          No hay movimientos que coincidan con los filtros seleccionados.
          {fechaInicio && fechaFin && (
            <div className="mt-3">
              <button
                type="button"
                onClick={cargarRangoFirebase}
                disabled={cargandoRango}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-black uppercase tracking-wider"
              >
                <DownloadCloud size={14} /> Consultar este rango en Firebase
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {movimientosPaginados.map((m) => {
            const meta = getMetaMovimiento(m);
            const itemsObj = m.items || m.carritoObj || {};
            const totalUds = Object.values(itemsObj).reduce((a, b) => a + (Number(b) || 0), 0);
            const fotosList =
              Array.isArray(m.fotos) && m.fotos.length > 0
                ? m.fotos
                : m.foto
                  ? [m.foto]
                  : [];
            const faltantes = meta.esIngreso ? calcularFaltantesFactura(m.facturaDetalle || []) : [];
            const esIncompleta = meta.esIngreso && m.estadoRecepcion === 'INCOMPLETA';

            const puedeEditarEste =
              esAdmin || (!meta.esCompletado && m.creadoPor && m.creadoPor === perfil?.nombre);

            const bordeIzquierdo = meta.esIngreso
              ? 'border-l-emerald-500'
              : meta.esSalida
                ? 'border-l-red-500'
                : meta.direccionTransferencia === 'RECEPCION_A_ENVIOS'
                  ? 'border-l-indigo-500'
                  : 'border-l-purple-500';

            const signoTipo = meta.esIngreso ? '+' : meta.esSalida ? '-' : '⇄';

            return (
              <div
                key={m.id}
                className={`bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 border-l-[6px] ${bordeIzquierdo} p-4 md:p-5 shadow-sm hover:shadow-md transition-all`}
              >
                <div className="flex flex-col lg:grid lg:grid-cols-12 gap-4 items-start">
                  {/* COL 1: TIPO, DIRECCIÓN, FECHA Y MOTIVO */}
                  <div className="lg:col-span-4 space-y-2 w-full">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-widest border ${
                          meta.esIngreso
                            ? 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                            : meta.esSalida
                              ? 'bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800'
                              : meta.direccionTransferencia === 'RECEPCION_A_ENVIOS'
                                ? 'bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
                                : 'bg-purple-50 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-800'
                        }`}
                      >
                        {signoTipo}{' '}
                        {meta.esIngreso
                          ? 'INGRESO'
                          : meta.esSalida
                            ? 'EGRESO / SALIDA'
                            : meta.direccionTransferencia === 'RECEPCION_A_ENVIOS'
                              ? 'RECEPCIÓN → ENVÍOS'
                              : 'ENVÍOS → RECEPCIÓN'}
                      </span>

                      {meta.esSalida && (
                        <span className="px-2 py-0.5 rounded-md bg-orange-100 dark:bg-orange-900/30 text-orange-800 dark:text-orange-300 text-[10px] font-black uppercase border border-orange-200 dark:border-orange-800">
                          {m.motivoSalida || 'Daños / Merma'}
                        </span>
                      )}

                      {meta.esIngreso && m.estadoRecepcion && (
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase border ${
                            esIncompleta
                              ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-700'
                              : 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700'
                          }`}
                        >
                          {esIncompleta ? '⚠️ Incompleta' : '✓ Completa'}
                        </span>
                      )}
                    </div>

                    <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
                      {new Date(m.fechaCreacion).toLocaleString('es-VE')}
                    </div>

                    <div className="text-[11px] text-slate-500 dark:text-slate-400 space-y-0.5">
                      <div>
                        Registrado por: <strong className="text-slate-700 dark:text-slate-200">{m.creadoPor}</strong>
                      </div>
                      {meta.esSalida && (
                        <div>
                          Almacén afectado:{' '}
                          <strong className="text-red-600 dark:text-red-400 uppercase">
                            {etiquetaAlmacen(meta.origenKey)}
                          </strong>
                        </div>
                      )}
                      {meta.esIngreso && (
                        <div>
                          Destino:{' '}
                          <strong className="text-emerald-700 dark:text-emerald-400 uppercase">
                            {etiquetaAlmacen(meta.destinoKey)}
                          </strong>
                          {m.numeroFactura && (
                            <span className="ml-2 bg-slate-100 dark:bg-slate-700 px-1.5 py-0.5 rounded font-mono text-[10px] text-slate-700 dark:text-slate-200">
                              Fact: {m.numeroFactura}
                            </span>
                          )}
                        </div>
                      )}
                      {m.proveedorFactura && (
                        <div>
                          Proveedor: <strong className="text-slate-700 dark:text-slate-200">{m.proveedorFactura}</strong>
                        </div>
                      )}
                      {m.editadoPor && (
                        <div className="text-[10px] text-sky-600 dark:text-sky-400 font-semibold">
                          Editado por {m.editadoPor} ({new Date(m.fechaEdicion).toLocaleDateString('es-VE')})
                        </div>
                      )}
                    </div>

                    {m.nota && (
                      <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 p-2.5 rounded-xl text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                        <MessageSquare size={14} className="shrink-0 mt-0.5 text-amber-600" />
                        <span className="font-semibold leading-snug whitespace-pre-wrap">{m.nota}</span>
                      </div>
                    )}
                  </div>

                  {/* COL 2: PRODUCTOS Y FALTANTES DE FACTURA */}
                  <div className="lg:col-span-5 w-full space-y-2">
                    <div className="bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-700 p-3 rounded-xl">
                      <div className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1.5 flex justify-between">
                        <span>Productos ({Object.keys(itemsObj).length})</span>
                        <span className="text-slate-700 dark:text-slate-200">Total: {totalUds} uds</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                        {Object.entries(itemsObj).map(([k, q]) => (
                          <div
                            key={k}
                            className="flex items-center gap-1.5 bg-white dark:bg-slate-800 px-2.5 py-1.5 rounded-lg border border-slate-100 dark:border-slate-700"
                          >
                            <span
                              className={`font-black shrink-0 ${
                                meta.esIngreso
                                  ? 'text-emerald-600'
                                  : meta.esSalida
                                    ? 'text-red-600'
                                    : 'text-purple-600 dark:text-purple-400'
                              }`}
                            >
                              {q}x
                            </span>
                            <span className="font-semibold text-slate-700 dark:text-slate-200 truncate" title={k.replace('|', ' - ')}>
                              {k.replace('|', ' ')}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Faltantes de factura si es INCOMPLETA */}
                    {esIncompleta && faltantes.length > 0 && (
                      <div className="bg-amber-50/90 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 p-2.5 rounded-xl text-xs space-y-1">
                        <div className="text-[10px] font-black uppercase tracking-wider text-amber-800 dark:text-amber-300">
                          ⚠️ Faltantes Pendientes de Factura:
                        </div>
                        {faltantes.map((f) => (
                          <div key={f.index} className="text-[11px] font-bold text-amber-900 dark:text-amber-200 flex justify-between">
                            <span>{f.llaveCatalogo.replace('|', ' ')}</span>
                            <span>
                              Faltan {f.faltante} (recib. {f.cantidadRecibida}/{f.cantidadFacturada})
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Evidencias */}
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {m.facturaUrl && (
                        <a
                          href={m.facturaUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-900/30 border border-emerald-200 dark:border-emerald-800 px-2.5 py-1 rounded-lg font-black text-[10px] uppercase tracking-wider inline-flex items-center gap-1 hover:bg-emerald-100 transition-colors"
                        >
                          <FileText size={12} /> Ver Factura
                        </a>
                      )}
                      {fotosList.map((url, idx) => (
                        <a
                          key={idx}
                          href={url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-900/30 border border-sky-200 dark:border-sky-800 px-2.5 py-1 rounded-lg font-bold text-[10px] uppercase tracking-wider inline-flex items-center gap-1 hover:bg-sky-100 transition-colors"
                        >
                          <Camera size={12} /> Foto {idx + 1}
                        </a>
                      ))}
                      {!m.facturaUrl && fotosList.length === 0 && (
                        <span className="text-slate-400 text-[11px] italic">Sin soporte visual</span>
                      )}
                    </div>
                  </div>

                  {/* COL 3: ESTATUS Y ACCIONES */}
                  <div className="lg:col-span-3 w-full flex flex-col items-stretch lg:items-end gap-2">
                    {meta.esCompletado ? (
                      <div className="text-emerald-600 dark:text-emerald-400 font-black text-xs flex flex-col lg:items-end">
                        <span className="inline-flex items-center gap-1 bg-emerald-50 dark:bg-emerald-900/30 px-3 py-1 rounded-lg border border-emerald-200 dark:border-emerald-800">
                          <CheckCircle size={14} /> Aprobado / Completado
                        </span>
                        {m.aprobadoPor && (
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 font-medium">
                            Validado por {m.aprobadoPor}
                          </span>
                        )}
                      </div>
                    ) : (
                      <div className="flex flex-col lg:items-end gap-2 w-full">
                        <span className="bg-amber-100 dark:bg-amber-900/30 text-amber-800 dark:text-amber-300 px-3 py-1 rounded-lg text-[11px] font-black border border-amber-200 dark:border-amber-800 text-center">
                          Pendiente de Aprobación
                        </span>

                        {meta.esTransferencia &&
                          meta.direccionTransferencia === 'ENVIOS_A_RECEPCION' &&
                          puedeAprobarEnRecepcion && (
                            <button
                              onClick={() => aprobarTransferencia(m)}
                              className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs px-4 py-2 rounded-xl font-black uppercase tracking-wider shadow-sm transition-colors w-full lg:w-auto"
                            >
                              Aprobar Llegada (Recep.)
                            </button>
                          )}

                        {meta.esTransferencia &&
                          meta.direccionTransferencia === 'RECEPCION_A_ENVIOS' &&
                          puedeCertificarEnEnvios && (
                            <button
                              onClick={() => aprobarTransferencia(m)}
                              className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs px-4 py-2 rounded-xl font-black uppercase tracking-wider shadow-sm transition-colors w-full lg:w-auto"
                            >
                              Certificar Llegada (Envíos)
                            </button>
                          )}

                        {meta.esSalida && esAdmin && (
                          <button
                            onClick={() => aprobarSalida(m)}
                            className="bg-red-600 hover:bg-red-700 text-white text-xs px-4 py-2 rounded-xl font-black uppercase tracking-wider shadow-sm transition-colors w-full lg:w-auto"
                          >
                            Aprobar Salida
                          </button>
                        )}
                      </div>
                    )}

                    {/* Botón Completar Faltante en Ingresos Incompletos */}
                    {esIncompleta && puedeHacerIngreso && (
                      <button
                        type="button"
                        onClick={() => abrirModalCompletarFaltante(m)}
                        className="bg-amber-500 hover:bg-amber-600 text-white text-xs px-3.5 py-2 rounded-xl font-black uppercase tracking-wider shadow-sm flex items-center justify-center gap-1.5 transition-colors w-full lg:w-auto"
                      >
                        <PackageCheck size={14} /> Completar Faltante
                      </button>
                    )}

                    {/* Acciones de Corrección y Eliminación con Reversión */}
                    <div className="flex flex-wrap lg:flex-col gap-2 pt-2 border-t border-slate-100 dark:border-slate-700 w-full lg:items-end mt-1">
                      {puedeEditarEste && (
                        <button
                          type="button"
                          onClick={() => setMovimientoAEditar(m)}
                          className="text-[11px] text-sky-600 hover:text-sky-800 dark:text-sky-400 font-black uppercase tracking-wider inline-flex items-center gap-1 transition-colors"
                        >
                          <Edit size={13} /> Corregir / Editar
                        </button>
                      )}

                      {esAdmin && (
                        <button
                          type="button"
                          onClick={() => eliminarMovimiento(m)}
                          className="text-[11px] text-red-500 hover:text-red-700 dark:text-red-400 font-black uppercase tracking-wider inline-flex items-center gap-1 transition-colors"
                        >
                          <Trash2 size={13} /> Eliminar y Reversar Stock
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* PAGINACIÓN (20 POR PÁGINA) */}
      {totalPaginas > 1 && (
        <div className="pt-4 border-t border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="text-xs font-bold text-slate-500 dark:text-slate-400">
            Página {paginaSegura} de {totalPaginas} · {movimientosFiltrados.length} operaciones
          </div>
          <div className="flex items-center gap-1.5 flex-wrap justify-center">
            <button
              type="button"
              disabled={paginaSegura <= 1}
              onClick={() => setPaginaActual((p) => Math.max(1, p - 1))}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 disabled:opacity-40 flex items-center gap-1"
            >
              <ChevronLeft size={14} /> Anterior
            </button>

            {paginasVisibles.map((num, idx) => {
              const prev = paginasVisibles[idx - 1];
              const puntos = prev && num - prev > 1;
              return (
                <React.Fragment key={num}>
                  {puntos && <span className="px-1 text-xs font-bold text-slate-400">…</span>}
                  <button
                    type="button"
                    onClick={() => setPaginaActual(num)}
                    className={`min-w-[34px] h-9 px-2.5 rounded-xl text-xs font-black transition-all ${
                      num === paginaSegura
                        ? 'bg-sky-600 text-white shadow-sm'
                        : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-sky-400'
                    }`}
                  >
                    {num}
                  </button>
                </React.Fragment>
              );
            })}

            <button
              type="button"
              disabled={paginaSegura >= totalPaginas}
              onClick={() => setPaginaActual((p) => Math.min(totalPaginas, p + 1))}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 disabled:opacity-40 flex items-center gap-1"
            >
              Siguiente <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}

      {/* MODAL CREAR MOVIMIENTO */}
      {modalCrear && (
        <Suspense fallback={null}>
          <ModalCrearMovimiento
            tipo={modalCrear.tipo}
            direccionTransferencia={modalCrear.direccionTransferencia}
            catalogo={catalogo}
            stock={stock}
            db={db}
            appId={appId}
            loggear={loggear}
            perfil={perfil}
            dialogs={dialogs}
            onClose={() => setModalCrear(null)}
          />
        </Suspense>
      )}

      {/* MODAL EDITAR / CORREGIR MOVIMIENTO */}
      {movimientoAEditar && (
        <Suspense fallback={null}>
          <ModalEditarMovimiento
            movimiento={movimientoAEditar}
            catalogo={catalogo}
            db={db}
            appId={appId}
            loggear={loggear}
            perfil={perfil}
            dialogs={dialogs}
            onClose={() => setMovimientoAEditar(null)}
            onUpdated={actualizarMovimientoLocal}
          />
        </Suspense>
      )}

      {/* MODAL COMPLETAR FALTANTE DE FACTURA */}
      {modalFaltante && (
        <div className="fixed inset-0 bg-slate-900/75 backdrop-blur-sm z-[90] flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-white dark:bg-slate-800 rounded-3xl w-full max-w-lg shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden">
            <div className="p-5 border-b border-slate-100 dark:border-slate-700 flex justify-between items-center bg-amber-50 dark:bg-amber-950/30">
              <h3 className="text-lg font-black text-amber-900 dark:text-amber-300 flex items-center gap-2">
                <PackageCheck size={20} /> Completar Faltante de Ingreso
              </h3>
              <button
                type="button"
                onClick={() => setModalFaltante(null)}
                className="p-1.5 text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-full"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              <div className="text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-900 p-3 rounded-xl border border-slate-200 dark:border-slate-700">
                Factura: <strong>{modalFaltante.mov.numeroFactura || 'Sin número'}</strong> · Las unidades que confirmes ahora se sumarán directamente al almacén de <strong>Envíos</strong>.
              </div>

              {modalFaltante.faltantes.length > 0 ? (
                <div className="space-y-2.5">
                  {modalFaltante.faltantes.map((f) => (
                    <div
                      key={f.index}
                      className="flex items-center justify-between gap-3 bg-amber-50/60 dark:bg-amber-950/20 p-3 rounded-xl border border-amber-200 dark:border-amber-800"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-sm text-slate-800 dark:text-slate-100 truncate">
                          {f.llaveCatalogo.replace('|', ' - ')}
                        </div>
                        <div className="text-[11px] font-bold text-amber-700 dark:text-amber-300">
                          Pendiente: {f.faltante} uds (llegaron {f.cantidadRecibida} de {f.cantidadFacturada})
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[10px] font-black uppercase text-slate-500">Llegan:</span>
                        <input
                          type="number"
                          min="0"
                          max={f.faltante}
                          value={modalFaltante.cantidades[f.index] ?? f.faltante}
                          onChange={(e) =>
                            setModalFaltante((prev) => ({
                              ...prev,
                              cantidades: { ...prev.cantidades, [f.index]: e.target.value }
                            }))
                          }
                          className="w-16 p-2 rounded-lg border-2 border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-center font-black text-sm dark:text-white"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-xs font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/20 p-3 rounded-xl border border-amber-200">
                  Este ingreso fue marcado como incompleto manualmente sin líneas detalladas de factura. Si deseas agregar productos adicionales usa el botón &ldquo;Corregir / Editar&rdquo;, o confirma abajo para marcarlo como Completo.
                </div>
              )}

              <div>
                <label className="text-[10px] font-black uppercase text-slate-500 block mb-1 ml-1">
                  Nota de recepción del faltante (Opcional)
                </label>
                <input
                  type="text"
                  value={modalFaltante.nota}
                  onChange={(e) => setModalFaltante((prev) => ({ ...prev, nota: e.target.value }))}
                  placeholder="Ej: Recibido en segundo envío del proveedor"
                  className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold dark:text-white outline-none focus:border-amber-500"
                />
              </div>

              <div className="flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-900 p-3 rounded-xl border border-slate-200 dark:border-slate-700">
                <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
                  {modalFaltante.fotoUrl ? '✓ Foto de respaldo cargada' : 'Foto de respaldo (Opcional)'}
                </span>
                <label className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-black uppercase cursor-pointer inline-flex items-center gap-1.5">
                  {modalFaltante.subiendo ? <Loader2 size={13} className="animate-spin" /> : <Camera size={13} />}
                  {modalFaltante.fotoUrl ? 'Cambiar Foto' : 'Subir Foto'}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={subirFotoFaltante}
                    disabled={modalFaltante.subiendo}
                  />
                </label>
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setModalFaltante(null)}
                  className="flex-1 py-3 rounded-xl border border-slate-200 dark:border-slate-700 font-bold text-xs uppercase text-slate-500 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={confirmarCompletarFaltante}
                  disabled={modalFaltante.guardando || modalFaltante.subiendo}
                  className="flex-1 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs uppercase tracking-wider shadow-md flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {modalFaltante.guardando ? (
                    <>
                      <Loader2 size={15} className="animate-spin" /> Guardando...
                    </>
                  ) : (
                    'Confirmar Llegada'
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
