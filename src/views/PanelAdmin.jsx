import React, { useState, useMemo, useEffect, lazy, Suspense } from 'react';
import { Wallet, CheckSquare, Package, Gift, FileText, ShieldCheck, Eye, CalendarDays, Clock, AlertTriangle, CheckCircle, Percent, Power, PowerOff, X, UploadCloud, Loader2, ImageIcon, MessageSquare, Database, DownloadCloud, Upload, Ban, Search, Edit3, Truck, Store as StoreIcon, Bike, RotateCcw, ArrowUpDown } from 'lucide-react';
import { StatusBadge, InputDark } from '../components/ui';

const ModalOrdenarEntregas = lazy(() => import('../components/modals/ModalOrdenarEntregas'));
import { setDoc, doc, updateDoc, increment, deleteDoc, getDocs, getDoc, collection, addDoc, deleteField } from 'firebase/firestore'; import { URL_GOOGLE_SCRIPT } from '../config/firebase';
import { compressImage } from '../utils/image';
import { ROLES } from '../config/constants';
import {
  normalizarTipoDespacho,
  esPedidoRecepcion,
  calcularNumeracionDiaria,
  ddmmyyyyToIso
} from '../utils/numeracion';
import {
  round2,
  parseNumero,
  getTasaPedido,
  calcularDesgloseTdc,
  calcularResumenHibrido,
  tieneDesglosePagos,
  analizarPagoPedido,
  METODOS_PAGO_UNICOS,
  detectarMetodoPagoResumen,
  construirPagoUnico
} from '../utils/pagos';

export default function PanelAdmin({ perfil, config, pedidos, stock, db, appId, dialogs, loggear, onCambiarFechaDespacho, onRenombrarAsesora, onCargarPorRango }) {
  const [vistaAdmin, setVistaAdmin] = useState(perfil?.role === ROLES.AUDITORIA ? 'auditoria' : 'pendientes');
  const esAuditor = [ROLES.AUDITORIA, ROLES.ADMIN].includes(perfil?.role);
  const esAdmin = [ROLES.ADMIN, ROLES.ADMINISTRACION].includes(perfil?.role);
  const esAdminSupremo = perfil?.role === ROLES.ADMIN;

  const [descForm, setDescForm] = useState({ porcentaje: '', inicio: '', fin: '' });
  const [modalValidacion, setModalValidacion] = useState(null);
  const [backupLoading, setBackupLoading] = useState(false);

  // 📅 Modal cambio de fecha de despacho
  const [modalFecha, setModalFecha] = useState(null); // { pedido, nuevaFecha }
  const [guardandoFecha, setGuardandoFecha] = useState(false);

  // 🔢 Modal reordenar entregas Tienda / Delivery (Admin y Administración)
  const [modalOrdenEntregas, setModalOrdenEntregas] = useState(null); // { tipo, fechaIso, pedidoId, incluirPendientes }

  // 👩 Modal renombrar asesora
  const [modalAsesora, setModalAsesora] = useState(null); // { nombreAntiguo, nombreNuevo }
  const [renombrando, setRenombrando] = useState(false);
  const [cargandoRango, setCargandoRango] = useState(false);

  const [busqueda, setBusqueda] = useState('');
  const [mostrarAnulados, setMostrarAnulados] = useState(false);
  const [filtroDespacho, setFiltroDespacho] = useState('Todos');

  const getVeneziaDate = () => {
    const d = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Caracas" }));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const hoyStr = getVeneziaDate();

  const getFechaOperativaObj = (timestamp) => {
    const d = new Date(new Date(timestamp).toLocaleString("en-US", { timeZone: "America/Caracas" }));
    if (d.getHours() > 12 || (d.getHours() === 12 && d.getMinutes() >= 30)) {
      d.setDate(d.getDate() + 1);
    }
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const visual = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
    return { iso, visual };
  };

  const getFechaFiltroObj = (pedido) => {
    if (pedido.fechaDespacho && pedido.fechaDespacho.includes('/')) {
      const [dd, mm, yyyy] = pedido.fechaDespacho.split('/');
      return {
        iso: `${yyyy}-${mm}-${dd}`,
        visual: pedido.fechaDespacho
      };
    }
    return getFechaOperativaObj(pedido.fechaCreacion);
  };

  const [fechaInicio, setFechaInicio] = useState(hoyStr);
  const [fechaFin, setFechaFin] = useState(hoyStr);

  useEffect(() => {
    if (config) {
      setDescForm({ porcentaje: config.descuentoGlobalPorcentaje || '', inicio: config.descuentoGlobalInicio || '', fin: config.descuentoGlobalFin || '' });
    }
  }, [config]);

  const recolectarDataBackup = async () => {
    const data = { pedidos: [], cierres_inventario: [], movimientos: [], logs: [], users: [], inventario: {}, config: {} };
    const cols = ['pedidos', 'cierres_inventario', 'movimientos', 'logs', 'users'];
    for (const c of cols) {
      const snap = await getDocs(collection(db, 'artifacts', appId, 'public', 'data', c));
      snap.forEach(d => data[c].push({ id: d.id, ...d.data() }));
    }
    const docs = ['catalogo', 'stock', 'notas'];
    for (const d of docs) {
      const snap = await getDoc(doc(db, 'artifacts', appId, 'public', 'data', 'inventario', d));
      if (snap.exists()) data.inventario[d] = snap.data();
    }
    const snapConfig = await getDoc(doc(db, 'artifacts', appId, 'public', 'data', 'config', 'general'));
    if (snapConfig.exists()) data.config = snapConfig.data();
    const snapZonas = await getDoc(doc(db, 'artifacts', appId, 'public', 'data', 'config', 'zonas_delivery'));
    if (snapZonas.exists()) data.zonas_delivery = snapZonas.data();
    return data;
  };

  const triggerBackup = async (isAuto = false) => {
    if (!URL_GOOGLE_SCRIPT) return;
    if (!isAuto) setBackupLoading(true);
    try {
      const payload = await recolectarDataBackup();
      const jsonStr = JSON.stringify(payload);
      const fileBlob = new Blob([jsonStr], { type: 'application/json' });
      const reader = new FileReader();
      reader.readAsDataURL(fileBlob);
      reader.onloadend = async () => {
        const base64data = reader.result.split(',')[1];
        await fetch(URL_GOOGLE_SCRIPT, {
          method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            tokenSecreto: import.meta.env.VITE_UPLOAD_TOKEN,
            fileName: `Backup_Bluher_${hoyStr.replace(/\//g, '-')}.json`,
            mimeType: 'application/json', data: base64data
          })
        });
        await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'config', 'general'), { ultimaFechaBackup: hoyStr }, { merge: true });

        if (isAuto) { loggear('BACKUP_AUTO', 'Respaldo automático del día guardado en Drive.'); }
        else {
          loggear('BACKUP_MANUAL', 'El administrador generó un respaldo manual.');
          dialogs.alert("El respaldo del sistema ha sido comprimido y enviado a tu Google Drive exitosamente.", "Backup Completado");
        }
        if (!isAuto) setBackupLoading(false);
      };
    } catch (e) {
      console.error(e);
      if (!isAuto) { dialogs.alert("Ocurrió un error al generar el respaldo.", "Error"); setBackupLoading(false); }
    }
  };

  useEffect(() => {
    if (esAdminSupremo && config && config.ultimaFechaBackup !== hoyStr && !backupLoading) {
      triggerBackup(true);
    }
  }, [esAdminSupremo, config?.ultimaFechaBackup, hoyStr]);

  const handleRestaurarBackup = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    dialogs.prompt("⚠️ ADVERTENCIA CRÍTICA:\nEstás a punto de sobrescribir toda la base de datos actual con este archivo de respaldo. Se borrará la información reciente.\n\nEscribe la palabra 'RESTAURAR' para confirmar:", async (textoConfirmacion) => {
      if (textoConfirmacion !== 'RESTAURAR') {
        dialogs.alert("Palabra de seguridad incorrecta. Operación cancelada por seguridad.");
        return;
      }

      setBackupLoading(true);
      try {
        const reader = new FileReader();
        reader.onload = async (event) => {
          try {
            const data = JSON.parse(event.target.result);
            const colecciones = ['pedidos', 'cierres_inventario', 'movimientos', 'logs', 'users'];
            for (const col of colecciones) {
              if (data[col]) {
                for (const docData of data[col]) {
                  const { id, ...resto } = docData;
                  await setDoc(doc(db, 'artifacts', appId, 'public', 'data', col, id), resto);
                }
              }
            }
            if (data.inventario) {
              if (data.inventario.catalogo) await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'inventario', 'catalogo'), data.inventario.catalogo);
              if (data.inventario.stock) await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'inventario', 'stock'), data.inventario.stock);
              if (data.inventario.notas) await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'inventario', 'notas'), data.inventario.notas);
            }
            if (data.config) { await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'config', 'general'), data.config); }
            if (data.zonas_delivery) { await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'config', 'zonas_delivery'), data.zonas_delivery); }

            loggear('BACKUP_RESTAURADO', 'Se ejecutó una restauración de base de datos desde un archivo local.');
            dialogs.alert("Restauración completada con éxito. Por favor recarga la página para ver los cambios.", "Éxito");
          } catch (err) {
            console.error(err);
            dialogs.alert("El archivo seleccionado no es válido o está corrupto.", "Error");
          } finally { setBackupLoading(false); }
        };
        reader.readAsText(file);
      } catch (err) { setBackupLoading(false); dialogs.alert("Error leyendo el archivo."); }
    }, "Confirmación Requerida");

    e.target.value = '';
  };

  const pendientesOrdenados = useMemo(() => {
    return pedidos
      .filter(p => p.status === 'Pendiente')
      .sort((a, b) => a.fechaCreacion - b.fechaCreacion);
  }, [pedidos]);

  const historialFiltrado = useMemo(() => {
    let todosHistorial = pedidos.filter(p => p.status !== 'Pendiente');

    if (!mostrarAnulados) {
      todosHistorial = todosHistorial.filter(p => p.status !== 'Anulado');
    }

    if (fechaInicio && fechaFin) {
      todosHistorial = todosHistorial.filter(p => {
        const opIso = getFechaFiltroObj(p).iso;
        return opIso >= fechaInicio && opIso <= fechaFin;
      });
    }

    return todosHistorial.sort((a, b) => b.fechaCreacion - a.fechaCreacion);
  }, [pedidos, fechaInicio, fechaFin, mostrarAnulados]);

  // Numeración diaria unificada para Tienda y Delivery (idéntica a Recepción y Ventas)
  const numeracionRecepcionValidada = useMemo(() => {
    return calcularNumeracionDiaria(pedidos, {
      soloTipos: ['Tienda', 'Delivery'],
      incluirPendientes: false
    });
  }, [pedidos]);

  const numeracionRecepcionConPendientes = useMemo(() => {
    return calcularNumeracionDiaria(pedidos, {
      soloTipos: ['Tienda', 'Delivery'],
      incluirPendientes: true
    });
  }, [pedidos]);

  const listado = useMemo(() => {
    let base = vistaAdmin === 'pendientes' ? pendientesOrdenados : historialFiltrado;

    if (filtroDespacho !== 'Todos') {
      base = base.filter(p => normalizarTipoDespacho(p.tipoDespacho) === filtroDespacho);
    }

    if (busqueda.trim()) {
      const busquedaMinuscula = busqueda.toLowerCase();
      base = base.filter(p => p.clienteNombre?.toLowerCase().includes(busquedaMinuscula));
    }

    // Al ver Tienda o Delivery de un día específico en Historial, ordenar según el número de entrega (manual/automático)
    if (
      vistaAdmin === 'historial' &&
      ['Tienda', 'Delivery'].includes(filtroDespacho) &&
      fechaInicio &&
      fechaInicio === fechaFin
    ) {
      return [...base].sort((a, b) => {
        const numA = numeracionRecepcionValidada[a.id] ?? 999999;
        const numB = numeracionRecepcionValidada[b.id] ?? 999999;
        if (numA !== numB) return numA - numB;
        return (a.fechaCreacion || 0) - (b.fechaCreacion || 0);
      });
    }

    return base;
  }, [vistaAdmin, pendientesOrdenados, historialFiltrado, busqueda, filtroDespacho, fechaInicio, fechaFin, numeracionRecepcionValidada]);

  const actualizarTasa = async () => {
    dialogs.prompt("Ingresa la nueva tasa del día en Bolívares (Bs/$):", async (nuevaTasa) => {
      const tasaSanitizada = nuevaTasa.replace(',', '.');
      const tasaNum = parseFloat(tasaSanitizada);
      if (isNaN(tasaNum) || tasaNum <= 0) { setTimeout(() => dialogs.alert("Ingresa un número válido."), 150); return; }
      try {
        const hoy = new Date().toLocaleDateString('es-VE');
        const hist = config.historialTasas || [];
        const nuevoHistorial = [{ fecha: hoy, tasa: tasaNum }, ...hist].filter((v, i, a) => a.findIndex(t => (t.fecha === v.fecha)) === i).slice(0, 15);
        await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'config', 'general'), { tasaDia: tasaNum, ultimaActualizacion: hoy, historialTasas: nuevoHistorial }, { merge: true });
        loggear('ACTUALIZACION_TASA', `Se cambió la tasa del día a: ${tasaNum} Bs/$`);
        setTimeout(() => dialogs.alert(`Tasa actualizada correctamente a ${tasaNum} Bs/$.`, "Éxito"), 150);
      } catch (e) { setTimeout(() => dialogs.alert("Error actualizando tasa.", "Error"), 150); }
    }, "Ajustar Tasa del Día");
  };

  const guardarDescuento = async (e) => {
    e.preventDefault();
    if (!descForm.porcentaje || !descForm.inicio || !descForm.fin) return dialogs.alert("Debes llenar el porcentaje y ambas fechas para activar la campaña.", "Datos incompletos");
    dialogs.confirm(`¿Estás seguro de activar un ${descForm.porcentaje}% de descuento en TODO EL SISTEMA desde el ${descForm.inicio} hasta el ${descForm.fin}?`, async () => {
      try {
        await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'config', 'general'), { descuentoGlobalPorcentaje: parseFloat(descForm.porcentaje), descuentoGlobalInicio: descForm.inicio, descuentoGlobalFin: descForm.fin, descuentoGlobalActivo: true }, { merge: true });
        loggear('DESCUENTO_ACTIVADO', `Campaña del ${descForm.porcentaje}% iniciada.`);
        setTimeout(() => dialogs.alert("La campaña de descuento global se ha activado exitosamente.", "Campaña Activa"), 150);
      } catch (error) { console.error(error); }
    }, "Activar Campaña");
  };

  const apagarDescuento = async () => {
    dialogs.confirm("¿Deseas APAGAR INMEDIATAMENTE la campaña de descuento actual? Los precios volverán a la normalidad.", async () => {
      try {
        await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'config', 'general'), { descuentoGlobalActivo: false }, { merge: true });
        loggear('DESCUENTO_APAGADO', `Campaña de descuento detenida manualmente.`);
        setTimeout(() => dialogs.alert("La campaña ha sido apagada.", "Campaña Detenida"), 150);
      } catch (error) { console.error(error); }
    }, "Apagar Campaña");
  };

  const abrirModalValidacion = (pedido, isEdit = false) => {
    const tasaInicial = getTasaPedido(pedido, config?.tasaDia || 1) || (config?.tasaDia || 1);
    const conDesglose = isEdit && tieneDesglosePagos(pedido);
    const analisisExistente = conDesglose ? analizarPagoPedido(pedido, tasaInicial) : null;

    // Solo abrir en pestaña Híbrido si realmente combinó 2+ canales o registró vueltos
    const abrirEnHibrido = Boolean(
      analisisExistente &&
      (analisisExistente.esHibrido || analisisExistente.vueltoUsd > 0 || analisisExistente.vueltoBs > 0)
    );

    const codigosValidos = new Set(METODOS_PAGO_UNICOS.map(m => m.codigo));
    let metodoInicial = 'PAGO_MOVIL';
    if (analisisExistente && codigosValidos.has(analisisExistente.metodoPagoCodigo)) {
      metodoInicial = analisisExistente.metodoPagoCodigo;
    } else if (pedido.moneda === 'ZELLE') {
      metodoInicial = 'ZELLE';
    } else if (pedido.moneda === 'BINANCE') {
      metodoInicial = 'BINANCE';
    }

    let tipo = 'ninguno';
    let monto = '';
    const monedaDifGuardada = pedido.monedaDiferencia || 'USD';

    if (pedido.sobranteUsd > 0) {
      tipo = 'sobrante';
      monto = monedaDifGuardada === 'VES' && pedido.sobranteBs > 0
        ? pedido.sobranteBs.toString()
        : pedido.sobranteUsd.toString();
    } else if (pedido.faltanteUsd > 0) {
      tipo = 'faltante';
      monto = monedaDifGuardada === 'VES' && pedido.faltanteBs > 0
        ? pedido.faltanteBs.toString()
        : pedido.faltanteUsd.toString();
    }

    setModalValidacion({
      pedido: pedido,
      modoPago: abrirEnHibrido ? 'hibrido' : 'simple',
      metodoPagoUnico: metodoInicial,
      tasaValidacion: tasaInicial.toString(),
      tipoDiferencia: tipo,
      montoDiferencia: monto,
      monedaDiferencia: monedaDifGuardada,
      file: null,
      previewUrl: isEdit && pedido.linkComprobanteAdmin ? pedido.linkComprobanteAdmin : '',
      subiendo: false,
      isEdit: isEdit,
      montoZelleUsd: analisisExistente?.zelleUsd > 0 ? round2(analisisExistente.zelleUsd).toString() : '',
      montoBinanceUsd: analisisExistente?.binanceUsd > 0 ? round2(analisisExistente.binanceUsd).toString() : '',
      montoPagoMovilBs: analisisExistente?.pagoMovilBs > 0 ? round2(analisisExistente.pagoMovilBs).toString() : '',
      montoPuntoVentaBs: analisisExistente?.puntoVentaBs > 0 ? round2(analisisExistente.puntoVentaBs).toString() : '',
      montoEfectivoUsd: analisisExistente?.efectivoUsd > 0 ? round2(analisisExistente.efectivoUsd).toString() : '',
      montoEfectivoBs: analisisExistente?.efectivoBs > 0 ? round2(analisisExistente.efectivoBs).toString() : '',
      montoTarjetaCreditoBs: analisisExistente?.tarjetaCreditoBs > 0 ? round2(analisisExistente.tarjetaCreditoBs).toString() : '',
      vueltoUsd: analisisExistente?.vueltoUsd > 0 ? round2(analisisExistente.vueltoUsd).toString() : '',
      vueltoBs: analisisExistente?.vueltoBs > 0 ? round2(analisisExistente.vueltoBs).toString() : ''
    });
  };

  const handlePasteComprobante = (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.indexOf('image') !== -1) {
        const blob = items[i].getAsFile();
        setModalValidacion(prev => ({ ...prev, file: blob, previewUrl: URL.createObjectURL(blob) }));
        break;
      }
    }
  };

  const procesarValidacionDefinitiva = async () => {
    if (!modalValidacion) return;
    const {
      pedido,
      modoPago,
      metodoPagoUnico = 'PAGO_MOVIL',
      tasaValidacion,
      tipoDiferencia,
      montoDiferencia,
      monedaDiferencia,
      file,
      isEdit,
      montoZelleUsd,
      montoBinanceUsd,
      montoPagoMovilBs,
      montoPuntoVentaBs,
      montoEfectivoUsd,
      vueltoUsd,
      montoEfectivoBs,
      montoTarjetaCreditoBs,
      vueltoBs
    } = modalValidacion;

    const tasaVal = parseNumero(tasaValidacion) || getTasaPedido(pedido, config?.tasaDia || 1);
    const esModoHibrido = modoPago === 'hibrido';
    const metodoEsBs = ['PAGO_MOVIL', 'PUNTO_VENTA', 'EFECTIVO_BS', 'TDC'].includes(metodoPagoUnico);

    let resumenFinal = null;
    let infoMetodoFinal = null;

    if (esModoHibrido) {
      resumenFinal = calcularResumenHibrido({
        montoPedidoUsd: pedido.montoUsd || 0,
        tasa: tasaVal,
        zelleUsd: montoZelleUsd,
        binanceUsd: montoBinanceUsd,
        efectivoUsd: montoEfectivoUsd,
        vueltoUsd,
        pagoMovilBs: montoPagoMovilBs,
        puntoVentaBs: montoPuntoVentaBs,
        tarjetaCreditoBs: montoTarjetaCreditoBs,
        efectivoBs: montoEfectivoBs,
        vueltoBs
      });

      if (!pedido.esRegalo && (parseNumero(pedido.montoUsd) > 0) && !resumenFinal.hayAlgunPago) {
        return dialogs.alert("En modo Pago Híbrido / Combinado debes ingresar al menos un monto recibido, o cambiar a Pago Único.", "Montos Vacíos");
      }
      if ((resumenFinal.ventasVesBruto > 0 || resumenFinal.vueltoBs > 0) && tasaVal <= 0) {
        return dialogs.alert("Debes ingresar una Tasa de Validación mayor a 0 para convertir los pagos en Bs.", "Tasa Inválida");
      }
      infoMetodoFinal = detectarMetodoPagoResumen({ ...resumenFinal, moneda: pedido.moneda });
    } else {
      if (tipoDiferencia !== 'ninguno' && (!montoDiferencia || parseNumero(montoDiferencia) <= 0)) {
        return dialogs.alert("Debes ingresar un monto válido para el faltante o sobrante.", "Monto Inválido");
      }
      if (!pedido.esRegalo && (metodoEsBs || (tipoDiferencia !== 'ninguno' && monedaDiferencia === 'VES')) && tasaVal <= 0) {
        return dialogs.alert("Debes ingresar una Tasa de Validación válida para convertir los pagos o diferencias en Bs.", "Tasa Inválida");
      }
      const resUnico = construirPagoUnico({
        metodo: metodoPagoUnico,
        montoPedidoUsd: pedido.montoUsd || 0,
        tasa: tasaVal,
        tipoDiferencia,
        montoDiferencia,
        monedaDiferencia
      });
      resumenFinal = resUnico.resumen;
      infoMetodoFinal = {
        esHibrido: resUnico.esHibrido,
        canalesActivos: resUnico.canalesActivos,
        metodoPagoCodigo: resUnico.metodoPagoCodigo,
        metodoPagoLabel: resUnico.metodoPagoLabel
      };
    }

    setModalValidacion(prev => ({ ...prev, subiendo: true }));
    try {
      let urlComprobanteAdmin = pedido.linkComprobanteAdmin || '';

      if (file && URL_GOOGLE_SCRIPT) {
        const base64Data = await compressImage(file, 800, 0.7);
        const response = await fetch(URL_GOOGLE_SCRIPT, {
          method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ tokenSecreto: import.meta.env.VITE_UPLOAD_TOKEN, fileName: `ExtractoAdmin_${Date.now()}.jpg`, mimeType: 'image/jpeg', data: base64Data })
        });
        const result = await response.json();
        if (result.url) urlComprobanteAdmin = result.url;
      }

      if (!isEdit && !pedido.esAbono) {
        const stockRef = doc(db, 'artifacts', appId, 'public', 'data', 'inventario', 'stock');
        const updates = {};
        const almacenDestino = ['Tienda', 'Entrega en tienda', 'Delivery'].includes(pedido.tipoDespacho) ? 'recepcion' : 'envios';

        const carritoTotal = { ...(pedido.carritoObj || {}) };
        if (pedido.carritoObsequiosObj) {
          Object.entries(pedido.carritoObsequiosObj).forEach(([key, qty]) => {
            carritoTotal[key] = (carritoTotal[key] || 0) + qty;
          });
        }

        let countBoosters = 0;
        const boosterKeys = ["Booster de Hidratacion|Unidad", "Booster de Reparacion|Unidad", "Booster de Nutricion|Unidad", "Booster Profesional|Unidad"];
        Object.entries(carritoTotal).forEach(([k, qty]) => {
          if (boosterKeys.includes(k)) countBoosters += qty;
        });

        if (countBoosters > 0) {
          const concentradosActuales = carritoTotal["Concentrado|Unidad"] || 0;
          if (concentradosActuales < countBoosters) {
            carritoTotal["Concentrado|Unidad"] = concentradosActuales + (countBoosters - concentradosActuales);
          }
        }

        Object.entries(carritoTotal).forEach(([itemKey, qty]) => {
          updates[itemKey] = { [almacenDestino]: increment(-qty) };
        });

        if (Object.keys(updates).length > 0) {
          await setDoc(stockRef, updates, { merge: true });
        }
      }

      // --- Sello Dinámico de Validación en Zona Horaria CCS ---
      const dReal = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Caracas" }));
      const fechaValidacionActual = `${String(dReal.getDate()).padStart(2, '0')}/${String(dReal.getMonth() + 1).padStart(2, '0')}/${dReal.getFullYear()}`;

      let sobranteUsd = 0;
      let faltanteUsd = 0;
      let totalRecaudadoUsd = 0;
      const esRealmenteHibrido = Boolean(infoMetodoFinal?.esHibrido);
      const etiquetaMetodoValidado = pedido.esRegalo ? 'Regalo VIP' : (infoMetodoFinal?.metodoPagoLabel || 'Pago Móvil / Transf.');

      let payloadPedido = {
        status: isEdit ? pedido.status : 'Validado',
        tasaValidacion: tasaVal > 0 ? tasaVal : (config?.tasaDia || 1),
        fechaValidacion: isEdit && pedido.fechaValidacion ? pedido.fechaValidacion : fechaValidacionActual
      };

      if (pedido.esRegalo) {
        payloadPedido = {
          ...payloadPedido,
          pagoHibrido: false,
          pagoDesglosado: false,
          metodoPagoValidado: 'Regalo VIP'
        };
      } else {
        sobranteUsd = resumenFinal.sobranteUsd;
        faltanteUsd = resumenFinal.faltanteUsd;
        totalRecaudadoUsd = round2(resumenFinal.totalRecaudadoUsd);

        const guardarDifBs = !esModoHibrido && tipoDiferencia !== 'ninguno' && monedaDiferencia === 'VES';
        const sobranteBs = guardarDifBs && tipoDiferencia === 'sobrante' ? round2(parseNumero(montoDiferencia)) : 0;
        const faltanteBs = guardarDifBs && tipoDiferencia === 'faltante' ? round2(parseNumero(montoDiferencia)) : 0;

        payloadPedido = {
          ...payloadPedido,
          pagoHibrido: esRealmenteHibrido,
          pagoDesglosado: true,
          metodoPagoValidado: etiquetaMetodoValidado,
          sobranteUsd,
          faltanteUsd,
          sobranteBs,
          faltanteBs,
          monedaDiferencia: !esModoHibrido && tipoDiferencia !== 'ninguno' ? monedaDiferencia : deleteField(),
          montoZelleUsd: round2(resumenFinal.zelleUsd),
          montoBinanceUsd: round2(resumenFinal.binanceUsd),
          montoPagoMovilBs: round2(resumenFinal.pagoMovilBs),
          montoPuntoVentaBs: round2(resumenFinal.puntoVentaBs),
          montoEfectivoUsd: round2(resumenFinal.efectivoUsd),
          montoEfectivoBs: round2(resumenFinal.efectivoBs),
          montoTarjetaCreditoBs: round2(resumenFinal.tarjetaCreditoBs),
          vueltoUsd: round2(resumenFinal.vueltoUsd),
          vueltoBs: round2(resumenFinal.vueltoBs),
          recargoTdcBs: round2(resumenFinal.recargoTdcBs),
          recargoTdcUsd: round2(resumenFinal.recargoTdcUsd),
          totalRecaudadoUsd,
          totalRecaudadoBs: round2(resumenFinal.ventasVesNeto)
        };
      }

      if (!isEdit && pedido.esAbono) {
        await addDoc(collection(db, 'artifacts', appId, 'public', 'data', 'ingresos_caja'), {
          concepto: `Abono a Consignación - ${pedido.clienteNombre}`,
          monto: totalRecaudadoUsd,
          moneda: 'USD',
          metodo: etiquetaMetodoValidado,
          referencia: pedido.referencia,
          creadoPor: perfil.nombre,
          fecha: Date.now()
        });
      }

      if (!isEdit && (sobranteUsd > 0 || faltanteUsd > 0)) {
        const tipoNota = sobranteUsd > 0 ? `Sobrante a favor del cliente: $${sobranteUsd.toFixed(2)}` : `Faltante deudor: $${faltanteUsd.toFixed(2)}`;
        payloadPedido.notasAuditoria = [...(pedido.notasAuditoria || []), {
          fecha: Date.now(),
          texto: `Validación con Diferencia - ${tipoNota}`,
          autor: 'SISTEMA'
        }];
      }

      if (urlComprobanteAdmin) payloadPedido.linkComprobanteAdmin = urlComprobanteAdmin;

      await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'pedidos', pedido.id), payloadPedido);

      loggear(isEdit ? 'PAGO_CORREGIDO' : 'PAGO_VALIDADO', `${isEdit ? 'Corrección de validación' : (pedido.esAbono ? 'Validación de Abono' : 'Aprobación y descuento de stock')}: ${pedido.clienteNombre} [${etiquetaMetodoValidado}]`);
      dialogs.alert(isEdit ? "La validación fue actualizada correctamente." : (pedido.esAbono ? "El pago del abono ha sido verificado y registrado en el reporte de ingresos a caja." : "El pago fue aprobado, el extracto guardado y el inventario descontado exitosamente."), "Éxito");
      setModalValidacion(null);
    } catch (e) {
      console.error(e);
      dialogs.alert("Ocurrió un error al validar el pago o subir el archivo.", "Error");
      setModalValidacion(prev => ({ ...prev, subiendo: false }));
    }
  };

  const rechazarPago = (pedido) => {
    dialogs.prompt(`Escribe el motivo de devolución a Ventas:\n(Ej: Falta dinero, Capture falso, Sin stock)`, async (motivo) => {
      if (!motivo) return;
      setTimeout(() => {
        dialogs.prompt("¿Cuánto dinero FALTÓ en el pago?\n\nIngresa el monto en dólares ($). Deja 0 si devuelves por otra razón.", async (valFaltante) => {
          let faltanteUsd = parseFloat(valFaltante.replace(',', '.')) || 0;
          try {
            await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'pedidos', pedido.id), { status: 'Rechazado', motivoRechazo: motivo, faltanteUsd });
            loggear('PAGO_RECHAZADO', `Devolución: ${pedido.clienteNombre} (Faltante: $${faltanteUsd})`);
            setTimeout(() => dialogs.alert("El pedido ha sido devuelto a ventas.", "Pedido Devuelto"), 150);
          } catch (e) { console.error(e); }
        }, "Monto Faltante");
      }, 150);
    }, "Devolver Pedido");
  };

  const anularPedido = (pedido) => {
    dialogs.prompt(`Estás a punto de ANULAR el pedido de ${pedido.clienteNombre}.\n\nEsta operación mantendrá el registro pero lo excluirá de los reportes financieros.\n\nEscribe el motivo de la anulación (Obligatorio):`, async (motivo) => {
      if (!motivo) return;
      try {
        await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'pedidos', pedido.id), {
          status: 'Anulado',
          motivoAnulacion: motivo,
          anuladoPor: perfil.nombre,
          fechaAnulacion: Date.now(),
          montoUsd: 0, montoVes: 0,
          notasAuditoria: [...(pedido.notasAuditoria || []), { fecha: Date.now(), texto: `ORDEN ANULADA: ${motivo}`, autor: 'SISTEMA' }]
        });
        loggear('PEDIDO_ANULADO', `Administrador anuló el pedido de ${pedido.clienteNombre} por: ${motivo}`);
        dialogs.alert("Pedido anulado exitosamente.", "Completado");
      } catch (e) { console.error(e); dialogs.alert("Error anulando pedido."); }
    }, "Confirmar Anulación");
  };

  const revisionRapida = async (p) => {
    if (!esAuditor) return;
    try {
      await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'pedidos', p.id), { auditado: true });
      loggear('AUDITORIA_RAPIDA', `Revisión rápida aprobada para ${p.clienteNombre}`);
    } catch (e) { console.error(e); }
  };

  const marcarAuditoriaConNota = async (pedido) => {
    if (!esAuditor) return;
    dialogs.prompt("Escribe un comentario o nota de auditoría para este pedido:", async (nota) => {
      if (!nota) return;
      try {
        const notasExistentes = pedido.notasAuditoria || [];
        const nuevasNotas = [...notasExistentes, { fecha: Date.now(), texto: nota, autor: perfil?.nombre || 'Auditor' }];
        await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'pedidos', pedido.id), { auditado: true, notasAuditoria: nuevasNotas });
        loggear('AUDITORIA_NOTA', `Añadió comentario a: ${pedido.clienteNombre}`);
      } catch (e) { console.error(e); }
    }, "Nuevo Comentario");
  };

  const dejarComentarioComplementario = async (pedido) => {
    dialogs.prompt("Escribe un comentario o nota complementaria para este pedido:", async (nota) => {
      if (!nota) return;
      try {
        const notasExistentes = pedido.notasAuditoria || [];
        const nuevasNotas = [...notasExistentes, { fecha: Date.now(), texto: `Nota Complementaria: ${nota}`, autor: perfil.nombre }];
        await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'pedidos', pedido.id), { notasAuditoria: nuevasNotas });
        loggear('NOTA_COMPLEMENTARIA', `Añadió nota complementaria a: ${pedido.clienteNombre}`);
      } catch (e) { console.error(e); dialogs.alert("Error guardando el comentario."); }
    }, "Añadir Comentario");
  };

  const reversarValidacion = async (pedido) => {
    const esRecepcion = ['Tienda', 'Entrega en tienda', 'Delivery'].includes(pedido.tipoDespacho);
    const nombreAlmacen = esRecepcion ? 'Recepción (Tienda/Delivery)' : 'Envíos Nacionales';
    const avisoDespachado = pedido.status === 'Despachado'
      ? `\n\n🚨 IMPORTANTE: Este pedido ya figura como ENTREGADO / DESPACHADO. Al reversarlo volverá a Pendiente y se devolverá el stock al almacén de ${nombreAlmacen}.`
      : `\n\nEsto devolverá los productos al almacén de ${nombreAlmacen} y pondrá el pedido como Pendiente de nuevo.`;

    dialogs.prompt(`⚠️ ATENCIÓN: Estás a punto de REVERSAR la validación de ${pedido.clienteNombre}.${avisoDespachado}\n\nEscribe el motivo de la reversión para la auditoría:`, async (motivo) => {
      if (!motivo) return;

      try {
        if (!pedido.esAbono) {
          const stockRef = doc(db, 'artifacts', appId, 'public', 'data', 'inventario', 'stock');
          const updates = {};
          const almacenDestino = esRecepcion ? 'recepcion' : 'envios';

          const carritoDevolver = { ...(pedido.carritoObj || {}) };
          if (pedido.carritoObsequiosObj) {
            Object.entries(pedido.carritoObsequiosObj).forEach(([key, qty]) => {
              carritoDevolver[key] = (carritoDevolver[key] || 0) + qty;
            });
          }

          let countBoosters = 0;
          const boosterKeys = ["Booster de Hidratacion|Unidad", "Booster de Reparacion|Unidad", "Booster de Nutricion|Unidad", "Booster Profesional|Unidad"];
          Object.entries(carritoDevolver).forEach(([k, qty]) => {
            if (boosterKeys.includes(k)) countBoosters += qty;
          });

          if (countBoosters > 0) {
            const concentradosActuales = carritoDevolver["Concentrado|Unidad"] || 0;
            if (concentradosActuales < countBoosters) {
              carritoDevolver["Concentrado|Unidad"] = concentradosActuales + (countBoosters - concentradosActuales);
            }
          }

          Object.entries(carritoDevolver).forEach(([itemKey, qty]) => {
            const cantidad = Number(qty) || 0;
            if (cantidad > 0) {
              updates[itemKey] = { [almacenDestino]: increment(cantidad) };
            }
          });

          if (Object.keys(updates).length > 0) {
            await setDoc(stockRef, updates, { merge: true });
          }
        }

        const estabaDespachado = pedido.status === 'Despachado';
        const payloadPedido = {
          status: 'Pendiente',
          pagoHibrido: false,
          pagoDesglosado: false,
          metodoPagoValidado: deleteField(),
          sobranteUsd: 0,
          faltanteUsd: 0,
          sobranteBs: 0,
          faltanteBs: 0,
          monedaDiferencia: deleteField(),
          montoZelleUsd: 0,
          montoBinanceUsd: 0,
          montoPagoMovilBs: 0,
          montoPuntoVentaBs: 0,
          montoEfectivoUsd: 0,
          montoEfectivoBs: 0,
          montoTarjetaCreditoBs: 0,
          vueltoUsd: 0,
          vueltoBs: 0,
          recargoTdcBs: 0,
          recargoTdcUsd: 0,
          totalRecaudadoUsd: deleteField(),
          totalRecaudadoBs: deleteField(),
          tasaValidacion: deleteField(),
          fechaValidacion: deleteField(), // Al reversar limpiamos la fecha de afectación
          fechaEntregaFisica: deleteField(),
          ordenEntrega: deleteField(),
          ordenEntregaActualizadoPor: deleteField(),
          fechaOrdenEntrega: deleteField(),
          notasAuditoria: [...(pedido.notasAuditoria || []), {
            fecha: Date.now(),
            texto: pedido.esAbono
              ? `REVERSIÓN DE VALIDACIÓN DE ABONO. Motivo: ${motivo}`
              : `REVERSIÓN DE VALIDACIÓN${estabaDespachado ? ' (estaba Entregado/Despachado)' : ''} — Stock devuelto a ${nombreAlmacen}. Motivo: ${motivo}`,
            autor: perfil.nombre
          }]
        };

        await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'pedidos', pedido.id), payloadPedido);

        loggear('VALIDACION_REVERSADA', `Admin Supremo reversó el pago de ${pedido.clienteNombre} [${pedido.tipoDespacho || 'Nacional'}]. ${pedido.esAbono ? '' : `Stock devuelto a ${nombreAlmacen}.`}`);
        dialogs.alert(pedido.esAbono ? "La validación del abono ha sido anulada. El pago vuelve a estar pendiente." : `La validación ha sido anulada. Los productos regresaron al almacén de ${nombreAlmacen} y el pedido vuelve a estar Pendiente.`, "Reversión Exitosa");

      } catch (e) {
        console.error(e);
        dialogs.alert("Ocurrió un error al intentar reversar el pedido.", "Error Crítico");
      }
    }, "Confirmar Reversión");
  };

  const toggleRevisadoAuditor = async (pedido) => {
    if (!esAuditor) return;
    try {
      await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'pedidos', pedido.id), {
        revisadoAuditorPersonal: !pedido.revisadoAuditorPersonal
      });
    } catch (e) { console.error(e); }
  };

  const diasAuditoria = useMemo(() => {
    const dias = {};
    pedidos.forEach(p => {
      const { iso, visual } = getFechaFiltroObj(p);
      if (!dias[iso]) dias[iso] = { isoKey: iso, fecha: visual, total: 0, auditados: 0, fallas: 0, pedidos: [] };
      dias[iso].total++;
      if (p.auditado) dias[iso].auditados++;
      if (p.faltanteUsd > 0 || p.sobranteUsd > 0 || p.status === 'Rechazado' || p.status === 'Anulado') dias[iso].fallas++;
      dias[iso].pedidos.push(p);
    });
    return Object.values(dias).sort((a, b) => b.isoKey.localeCompare(a.isoKey));
  }, [pedidos]);

  const fechaHoy = new Date().toLocaleDateString('es-VE');
  const tasaActualizadaHoy = config?.ultimaActualizacion === fechaHoy;
  const isGlobalDiscountActiveStatus = config?.descuentoGlobalActivo;

  return (
    <div className="space-y-5 animate-in fade-in relative">

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-2">
        <div className="bg-[#003366] dark:bg-[#0B1C30] text-white p-5 rounded-xl border border-[#001E40] dark:border-[#26364A] shadow-card flex flex-col relative overflow-hidden h-full">
          <div className="relative z-10 mb-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-sky-200/80 mb-1">Tasa Bluher</div>
            <h2 className="font-display font-mono tabular-nums text-3xl font-bold">{config?.tasaDia || 1} <span className="text-base font-sans text-sky-200">Bs/$</span></h2>
            {!tasaActualizadaHoy && <div className="mt-2 text-[11px] font-semibold text-[#FFDCC3] bg-[#6E3900]/80 px-2.5 py-1 rounded-lg border border-[#904D00] inline-block">⚠️ Actualiza la tasa de hoy</div>}
          </div>
          {esAdmin && <button type="button" onClick={actualizarTasa} className="mt-auto bg-[#006398] hover:bg-[#0284C7] px-4 py-2.5 rounded-lg font-semibold text-xs shadow-sm transition-colors w-full relative z-10">Ajustar Tasa del Día</button>}
        </div>

        {esAdminSupremo && (
          <div className={`p-5 rounded-xl shadow-card relative overflow-hidden border flex flex-col h-full ${isGlobalDiscountActiveStatus ? 'bg-[#005137] border-[#006C4A] text-white' : 'bg-[#001E40] dark:bg-[#102034] border-[#003366] dark:border-[#26364A] text-white'}`}>
            <Percent size={96} className="absolute -right-5 -bottom-5 opacity-10 pointer-events-none" />
            <div className="flex justify-between items-start mb-3 relative z-10">
              <div>
                <h3 className="font-display text-base font-bold flex items-center gap-2">Campaña Global</h3>
                <p className="text-xs text-sky-200/80 mt-0.5">Rebaja automática en tienda.</p>
              </div>
              {isGlobalDiscountActiveStatus && (
                <span className="bg-[#85F8C4]/20 text-[#85F8C4] px-2.5 py-0.5 rounded-full text-[11px] font-semibold border border-[#85F8C4]/30 flex items-center gap-1"><Power size={11} /> Activa</span>
              )}
            </div>

            <div className="relative z-10 mt-auto">
              {isGlobalDiscountActiveStatus ? (
                <div className="flex flex-col sm:flex-row justify-between items-center gap-3 bg-white/10 p-3.5 rounded-lg border border-white/15">
                  <div>
                    <div className="font-display font-mono tabular-nums text-2xl font-bold">{config?.descuentoGlobalPorcentaje}% OFF</div>
                    <div className="text-[11px] font-medium mt-0.5 text-emerald-200">Hasta {config?.descuentoGlobalFin}</div>
                  </div>
                  <button type="button" onClick={apagarDescuento} className="bg-[#BF0715] hover:bg-[#93000B] text-white font-semibold py-2 px-4 rounded-lg flex items-center gap-1.5 shadow-sm transition-colors text-xs w-full sm:w-auto justify-center"><PowerOff size={15} /> Detener</button>
                </div>
              ) : (
                <form onSubmit={guardarDescuento} className="grid grid-cols-2 gap-2.5">
                  <div className="col-span-2 flex flex-col"><label className="text-[10px] font-semibold uppercase text-sky-200/80 mb-1">Rebaja (%)</label><input type="number" min="1" max="99" required value={descForm.porcentaje} onChange={e => setDescForm({ ...descForm, porcentaje: e.target.value })} className="px-2.5 py-2 rounded-lg bg-white/10 border border-white/20 outline-none text-white font-mono tabular-nums font-semibold text-xs" placeholder="Ej: 15" /></div>
                  <div className="flex flex-col"><label className="text-[10px] font-semibold uppercase text-sky-200/80 mb-1">Inicio</label><input type="date" required value={descForm.inicio} onChange={e => setDescForm({ ...descForm, inicio: e.target.value })} className="px-2 py-2 rounded-lg bg-white/10 border border-white/20 outline-none text-white font-medium text-xs" /></div>
                  <div className="flex flex-col"><label className="text-[10px] font-semibold uppercase text-sky-200/80 mb-1">Fin</label><input type="date" required value={descForm.fin} onChange={e => setDescForm({ ...descForm, fin: e.target.value })} className="px-2 py-2 rounded-lg bg-white/10 border border-white/20 outline-none text-white font-medium text-xs" /></div>
                  <div className="col-span-2 mt-1"><button type="submit" className="w-full bg-white text-[#001E40] hover:bg-[#EFF4FF] font-semibold py-2 rounded-lg shadow-sm transition-colors text-xs">Activar Campaña</button></div>
                </form>
              )}
            </div>
          </div>
        )}

        {esAdminSupremo && (
          <div className="bg-white dark:bg-[#102034] text-[#0B1C30] dark:text-white p-5 rounded-xl shadow-card relative overflow-hidden border border-[#C3C6D1]/75 dark:border-[#26364A] flex flex-col h-full">
            <Database size={92} className="absolute -right-5 -bottom-5 opacity-[0.06] pointer-events-none" />
            <div className="flex justify-between items-start mb-3 relative z-10">
              <div>
                <h3 className="font-display text-base font-bold flex items-center gap-2">Respaldo Base de Datos</h3>
                <p className="text-xs text-[#43474F] dark:text-slate-400 mt-0.5">Backup en Google Drive y JSON.</p>
              </div>
              {config?.ultimaFechaBackup === hoyStr && (
                <span className="bg-[#D3F9E6] text-[#002114] dark:bg-[#005137] dark:text-[#85F8C4] px-2.5 py-0.5 rounded-full text-[11px] font-semibold flex items-center gap-1"><CheckCircle size={11} /> Al día</span>
              )}
            </div>

            <div className="relative z-10 mt-auto bg-[#F8F9FF] dark:bg-[#0B1C30] p-3.5 rounded-lg border border-[#C3C6D1]/60 dark:border-[#26364A] flex flex-col gap-2.5">
              <div>
                <div className="text-[10px] font-semibold text-[#43474F] dark:text-slate-400 uppercase tracking-wider mb-0.5">Último backup</div>
                <div className="text-xs font-mono tabular-nums font-bold text-[#006C4A] dark:text-[#68DBA9]">{config?.ultimaFechaBackup === hoyStr ? 'Hoy — respaldado' : (config?.ultimaFechaBackup || 'Nunca')}</div>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => triggerBackup(false)} disabled={backupLoading} className="bg-[#001E40] hover:bg-[#003366] dark:bg-[#006398] dark:hover:bg-[#0284C7] text-white font-semibold py-2 px-3 rounded-lg flex items-center justify-center gap-1.5 shadow-sm transition-colors flex-1 text-xs disabled:opacity-50">
                  {backupLoading ? <Loader2 size={14} className="animate-spin" /> : <DownloadCloud size={14} />}
                  {backupLoading ? 'Generando...' : 'Backup'}
                </button>

                <label className="bg-white dark:bg-[#1B2B3F] hover:bg-[#EFF4FF] dark:hover:bg-[#26364A] text-[#0B1C30] dark:text-slate-200 border border-[#C3C6D1] dark:border-[#26364A] font-semibold py-2 px-3 rounded-lg flex items-center justify-center gap-1.5 transition-colors flex-1 cursor-pointer text-xs">
                  {backupLoading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                  {backupLoading ? 'Cargando...' : 'Restaurar'}
                  <input type="file" accept=".json" className="hidden" onChange={handleRestaurarBackup} disabled={backupLoading} />
                </label>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="bg-white dark:bg-[#102034] p-4 md:p-6 rounded-xl border border-[#C3C6D1]/75 dark:border-[#26364A] shadow-card">

        <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center mb-5 border-b border-[#C3C6D1]/70 dark:border-[#26364A] pb-4 gap-3">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="font-display text-lg md:text-xl font-bold text-[#0B1C30] dark:text-white flex items-center gap-2"><CheckSquare size={20} className="text-[#006398] dark:text-[#93CCFF]" /> Validación y Auditoría</h2>
            <span className="font-mono tabular-nums text-xs font-semibold px-2.5 py-0.5 rounded-full bg-[#FFDCC3] text-[#2F1500] dark:bg-[#6E3900] dark:text-[#FFDCC3]">
              {pendientesOrdenados.length} por validar
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 w-full xl:w-auto">
            <select
              value={filtroDespacho}
              onChange={e => setFiltroDespacho(e.target.value)}
              className="px-3 py-2 border border-[#C3C6D1] dark:border-[#26364A] rounded-lg bg-[#F8F9FF] dark:bg-[#0B1C30] text-xs font-semibold text-[#0B1C30] dark:text-white outline-none focus:border-[#006398] transition-colors"
            >
              <option value="Todos">Todos los despachos</option>
              <option value="Nacional">Nacional</option>
              <option value="Delivery">Delivery</option>
              <option value="Tienda">Tienda</option>
            </select>

            <div className="relative flex-1 sm:flex-none sm:w-56">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
              <input
                type="text"
                placeholder="Buscar cliente, ref. o #N..."
                className="w-full pl-9 pr-3 py-2 border border-[#C3C6D1] dark:border-[#26364A] rounded-lg bg-[#F8F9FF] dark:bg-[#0B1C30] text-xs font-medium text-[#0B1C30] dark:text-white outline-none focus:border-[#006398] transition-colors"
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
              />
            </div>

            {esAdmin && (
              <button
                type="button"
                onClick={() => setModalOrdenEntregas({
                  tipo: filtroDespacho === 'Delivery' ? 'Delivery' : 'Tienda',
                  fechaIso: vistaAdmin === 'historial' && fechaInicio ? fechaInicio : hoyStr,
                  pedidoId: null,
                  incluirPendientes: vistaAdmin === 'pendientes'
                })}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap transition-colors flex items-center justify-center gap-1.5 bg-[#006398] hover:bg-[#004F7A] text-white shadow-sm"
                title="Modificar número y orden de entregas Tienda / Delivery"
              >
                <ArrowUpDown size={14} /> Ordenar Entregas
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 mb-5 border-b border-[#C3C6D1]/60 dark:border-[#26364A] overflow-x-auto">
          {esAdmin && (
            <button type="button" onClick={() => setVistaAdmin('pendientes')} className={`px-3.5 py-2 text-sm font-semibold whitespace-nowrap border-b-2 -mb-px transition-colors ${vistaAdmin === 'pendientes' ? 'border-[#003366] dark:border-[#93CCFF] text-[#003366] dark:text-[#93CCFF]' : 'border-transparent text-[#43474F] dark:text-slate-400 hover:text-[#0B1C30] dark:hover:text-slate-200'}`}>
              Pendientes de Validar <span className="font-mono tabular-nums text-xs ml-1">({pendientesOrdenados.length})</span>
            </button>
          )}
          <button type="button" onClick={() => setVistaAdmin('historial')} className={`px-3.5 py-2 text-sm font-semibold whitespace-nowrap border-b-2 -mb-px transition-colors ${vistaAdmin === 'historial' ? 'border-[#003366] dark:border-[#93CCFF] text-[#003366] dark:text-[#93CCFF]' : 'border-transparent text-[#43474F] dark:text-slate-400 hover:text-[#0B1C30] dark:hover:text-slate-200'}`}>
            Historial General
          </button>
          {esAuditor && (
            <button type="button" onClick={() => setVistaAdmin('auditoria')} className={`px-3.5 py-2 text-sm font-semibold whitespace-nowrap border-b-2 -mb-px transition-colors ${vistaAdmin === 'auditoria' ? 'border-[#003366] dark:border-[#93CCFF] text-[#003366] dark:text-[#93CCFF]' : 'border-transparent text-[#43474F] dark:text-slate-400 hover:text-[#0B1C30] dark:hover:text-slate-200'}`}>
              Diario de Auditoría
            </button>
          )}
        </div>

        {vistaAdmin === 'historial' && (
          <div className="flex flex-col md:flex-row gap-4 mb-8 bg-slate-50 dark:bg-slate-900/50 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 items-end">
            <div className="flex-1 w-full">
              <label className="text-[10px] font-black uppercase text-slate-500 mb-1.5 ml-2 block">Desde (Fecha)</label>
              <input type="date" value={fechaInicio} onChange={e => setFechaInicio(e.target.value)} className="w-full p-3 border-2 border-slate-200 dark:border-slate-600 rounded-xl bg-white dark:bg-slate-800 font-bold outline-none focus:border-sky-500 text-sm transition-colors" />
            </div>
            <div className="flex-1 w-full">
              <label className="text-[10px] font-black uppercase text-slate-500 mb-1.5 ml-2 block">Hasta (Fecha)</label>
              <input type="date" value={fechaFin} onChange={e => setFechaFin(e.target.value)} className="w-full p-3 border-2 border-slate-200 dark:border-slate-600 rounded-xl bg-white dark:bg-slate-800 font-bold outline-none focus:border-sky-500 text-sm transition-colors" />
            </div>
            <div className="flex items-center gap-4 w-full md:w-auto">
              <label className="flex items-center gap-2 cursor-pointer bg-white dark:bg-slate-800 border-2 border-slate-200 dark:border-slate-600 px-4 py-3 rounded-xl font-bold text-sm select-none transition-colors w-full sm:w-auto justify-center">
                <input type="checkbox" className="w-4 h-4 accent-sky-500 rounded" checked={mostrarAnulados} onChange={(e) => setMostrarAnulados(e.target.checked)} />
                Mostrar Anulados
              </label>

              {onCargarPorRango && (
                <button
                  onClick={async () => {
                    setCargandoRango(true);
                    await onCargarPorRango(fechaInicio, fechaFin);
                    setCargandoRango(false);
                  }}
                  disabled={cargandoRango}
                  className="bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white font-bold py-3 px-5 rounded-xl text-xs flex items-center gap-2 transition-colors whitespace-nowrap shadow-md"
                >
                  {cargandoRango ? <><Loader2 size={14} className="animate-spin" /> Cargando...</> : <><DownloadCloud size={14} /> Cargar Rango</>}
                </button>
              )}

              {(fechaInicio !== hoyStr || fechaFin !== hoyStr) && (
                <button onClick={() => { setFechaInicio(hoyStr); setFechaFin(hoyStr); }} className="text-xs font-bold text-red-500 hover:text-red-700 bg-red-50 py-3 px-6 rounded-xl w-full md:w-auto transition-colors">Ver Solo Hoy</button>
              )}
            </div>
          </div>
        )}

        {['pendientes', 'historial'].includes(vistaAdmin) && (
          <div className="flex flex-col gap-6">
            {listado.length === 0 ? (
              <div className="p-12 text-center text-slate-400 font-bold border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-3xl">No hay pedidos para mostrar con estos filtros.</div>
            ) : listado.map((p, index) => {
              const tipoNorm = normalizarTipoDespacho(p.tipoDespacho);
              const esRecep = esPedidoRecepcion(p);
              const numEntrega = esRecep
                ? (p.status === 'Pendiente'
                    ? numeracionRecepcionConPendientes[p.id]
                    : numeracionRecepcionValidada[p.id])
                : null;
              const mostrarNumEntregaEnCirculo = esRecep && ['Tienda', 'Delivery'].includes(filtroDespacho) && numEntrega;
              const abrirOrdenDePedido = () => {
                if (!esAdmin || !esRecep || p.status === 'Anulado' || p.status === 'Rechazado' || p.esAbono) return;
                setModalOrdenEntregas({
                  tipo: tipoNorm,
                  fechaIso: ddmmyyyyToIso(p.fechaDespacho) || getFechaFiltroObj(p).iso || hoyStr,
                  pedidoId: p.id,
                  incluirPendientes: p.status === 'Pendiente'
                });
              };

              return (
              <div key={p.id} className={`relative flex flex-col lg:grid lg:grid-cols-12 gap-6 p-6 md:p-8 transition-all border-2 rounded-[2rem] shadow-sm 
                ${vistaAdmin === 'historial' && esAuditor && p.revisadoAuditorPersonal ? 'bg-teal-50/50 dark:bg-teal-900/10 border-teal-200 dark:border-teal-800'
                  : vistaAdmin === 'historial' && !p.auditado && p.status !== 'Anulado' ? 'bg-white dark:bg-slate-800 border-amber-300 dark:border-amber-700'
                    : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-600 hover:border-sky-300'}`}>

                <div
                  onClick={esAdmin && esRecep && p.status !== 'Anulado' && p.status !== 'Rechazado' && !p.esAbono ? abrirOrdenDePedido : undefined}
                  title={esAdmin && esRecep ? 'Clic para ajustar número y orden de entrega' : undefined}
                  className={`absolute -top-3 -left-3 text-white w-8 h-8 rounded-full flex items-center justify-center font-black border-2 border-white dark:border-slate-800 shadow-md z-10 ${
                    mostrarNumEntregaEnCirculo
                      ? (tipoNorm === 'Delivery' ? 'bg-fuchsia-600' : 'bg-purple-600')
                      : 'bg-[#003366] dark:bg-sky-600'
                  } ${esAdmin && esRecep && p.status !== 'Anulado' && p.status !== 'Rechazado' && !p.esAbono ? 'cursor-pointer hover:scale-110 transition-transform' : ''}`}
                >
                  {mostrarNumEntregaEnCirculo ? numEntrega : index + 1}
                </div>

                <div className="absolute top-5 right-6"><StatusBadge status={p.status} /></div>

                <div className="lg:col-span-5 flex flex-col justify-start">
                  <div className="font-bold text-xl text-slate-800 dark:text-slate-100 pr-24 leading-tight">
                    {p.clienteNombre}
                  </div>

                  <div className="text-[11px] font-black tracking-widest uppercase text-sky-600 dark:text-sky-400 mt-1 mb-3 flex items-center flex-wrap gap-2">
                    <span>Ingreso: {new Date(p.fechaCreacion).toLocaleDateString('es-VE')} {new Date(p.fechaCreacion).toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' })}</span>
                    <span className="bg-sky-100 dark:bg-sky-900/40 text-sky-800 dark:text-sky-300 px-2 py-0.5 rounded border border-sky-200 dark:border-sky-700">Pautado: {p.fechaDespacho || 'No asignado'}</span>

                    {p.esAbono && <span className="bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded border border-emerald-300 flex items-center gap-1"><Wallet size={12} /> ABONO PURO</span>}
                    {p.esConsignacion && <span className="bg-amber-100 text-amber-800 px-2 py-0.5 rounded border border-amber-300 flex items-center gap-1"><Package size={12} /> CONSIGNACIÓN</span>}

                    {tipoNorm === 'Delivery' && (
                      <span className="bg-fuchsia-100 text-fuchsia-700 dark:bg-fuchsia-900/40 dark:text-fuchsia-400 px-2 py-0.5 rounded border border-fuchsia-200 dark:border-fuchsia-800 flex items-center gap-1">
                        <Bike size={12} /> Delivery{numEntrega ? ` #${numEntrega}` : ''}
                      </span>
                    )}
                    {tipoNorm === 'Tienda' && (
                      <span className="bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-400 px-2 py-0.5 rounded border border-purple-200 dark:border-purple-800 flex items-center gap-1">
                        <StoreIcon size={12} /> Tienda{numEntrega ? ` #${numEntrega}` : ''}
                      </span>
                    )}
                    {esRecep && Number.isFinite(Number(p.ordenEntrega)) && Number(p.ordenEntrega) >= 1 && (
                      <span className="bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 px-1.5 py-0.5 rounded border border-amber-200 dark:border-amber-800 text-[9px]">
                        Orden Manual
                      </span>
                    )}
                    {tipoNorm === 'Nacional' && <span className="bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-400 px-2 py-0.5 rounded border border-orange-200 dark:border-orange-800 flex items-center gap-1"><Truck size={12} /> Nacional</span>}
                  </div>

                  <div className="text-xs font-semibold text-slate-500 flex items-center flex-wrap gap-2 mb-4">
                    <span className="bg-slate-100 dark:bg-slate-700 px-3 py-1.5 rounded-lg">Asesora: {p.asesora}</span>
                    {p.esMercadoLibre && <span className="bg-yellow-100 text-yellow-800 px-3 py-1.5 rounded-lg font-black uppercase tracking-widest border border-yellow-300">MercadoLibre</span>}
                  </div>

                  {p.tipoDespacho === 'Tienda' && p.retiroNombre && (
                    <div className="mb-4 text-xs font-bold text-purple-700 dark:text-purple-400 bg-purple-50 dark:bg-purple-900/20 p-3 rounded-xl border border-purple-100 dark:border-purple-800/50 flex flex-col">
                      <span className="uppercase tracking-widest text-[9px] mb-1 flex items-center gap-1 opacity-70"><StoreIcon size={12} /> Datos de Retiro</span>
                      <span>Retira: {p.retiroNombre} (C.I: {p.retiroCedula}) - Tlf: {p.retiroTelefono}</span>
                    </div>
                  )}
                  {p.tipoDespacho === 'Delivery' && p.deliveryHora && (
                    <div className="mb-4 text-xs font-bold text-fuchsia-700 dark:text-fuchsia-400 bg-fuchsia-50 dark:bg-fuchsia-900/20 p-3 rounded-xl border border-fuchsia-100 dark:border-fuchsia-800/50 flex flex-col">
                      <span className="uppercase tracking-widest text-[9px] mb-1 flex items-center gap-1 opacity-70"><Bike size={12} /> Programación de Delivery</span>
                      <span>Entregar a las: {p.deliveryHora}</span>
                    </div>
                  )}

                  <div className="text-[13px] font-medium text-slate-700 dark:text-slate-300 bg-[#f0f4f8] dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-4 mt-1 rounded-xl shadow-inner">
                    <span className="font-black text-sky-700 dark:text-sky-400 flex items-center gap-1.5 mb-2 uppercase tracking-wider text-[10px]"><Package size={14} /> {p.esAbono ? 'Detalle de Abono:' : 'Productos Facturados:'}</span>
                    {p.productos ? <div className={`whitespace-pre-wrap leading-relaxed ${p.esAbono ? 'text-emerald-600 font-bold' : ''}`}>{typeof p.productos === 'string' ? p.productos : JSON.stringify(p.productos)}</div> : 'Sin detalle.'}
                  </div>

                  {p.notaVentas && (
                    <div className="mt-3 bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-400 p-3 rounded-xl text-xs border border-amber-200 dark:border-amber-800/50 flex items-start gap-2 shadow-sm w-full">
                      <MessageSquare size={16} className="shrink-0 mt-0.5" />
                      <div className="flex-1 whitespace-pre-wrap font-bold">
                        <span className="uppercase tracking-widest text-[9px] block mb-0.5 opacity-70">Nota de Ventas:</span>
                        {p.notaVentas}
                      </div>
                    </div>
                  )}
                </div>

                <div className="lg:col-span-4 flex flex-col justify-start mt-4 lg:mt-0">
                  <div className="flex justify-between items-center border-b border-slate-100 dark:border-slate-700 pb-2 mb-3">
                    <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Análisis Financiero</span>
                    {esAuditor && vistaAdmin === 'historial' && (
                      <button
                        onClick={() => toggleRevisadoAuditor(p)}
                        className={`p-1.5 rounded-md transition-colors flex items-center gap-1 text-[10px] uppercase font-black tracking-wider ${p.revisadoAuditorPersonal ? 'bg-teal-100 text-teal-700 dark:bg-teal-900/40 dark:text-teal-400' : 'bg-slate-100 text-slate-400 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-500'}`}
                        title="Marcar o desmarcar como revisado personalmente"
                      >
                        <CheckSquare size={14} /> {p.revisadoAuditorPersonal ? 'Revisado' : 'Marcar'}
                      </button>
                    )}
                  </div>

                  {(() => {
                    if (p.status === 'Anulado') {
                      return (
                        <div className="bg-slate-100 dark:bg-slate-800 p-4 rounded-xl border border-slate-300 dark:border-slate-600 mb-4 opacity-70">
                          <div className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1 flex items-center gap-1"><Ban size={12} /> ORDEN ANULADA</div>
                          <div className="font-black text-slate-400 text-lg line-through">${(p.montoUsd || 0).toFixed(2)}</div>
                          <div className="text-xs text-red-500 font-bold mt-2 leading-tight">Motivo: {p.motivoAnulacion || 'Cancelado por el Administrador'}</div>
                        </div>
                      );
                    }
                    if (p.esRegalo) {
                      return (
                        <div className="font-black text-purple-600 dark:text-purple-400 text-lg flex items-center gap-2 bg-purple-50 dark:bg-purple-900/20 p-4 rounded-xl mb-4"><Gift size={20} /> REGALO VIP</div>
                      );
                    }

                    const tieneDesg = tieneDesglosePagos(p);
                    const pagoInfo = analizarPagoPedido(p, config?.tasaDia || 1);
                    const difTotal = Math.abs(pagoInfo.totalRecaudadoUsd - (p.montoUsd || 0)) >= 0.01;
                    const mostrarBadgeMetodo = p.status !== 'Pendiente' && (tieneDesg || Boolean(p.metodoPagoValidado));
                    const etiquetaMetodo = pagoInfo.metodoPagoLabel || p.metodoPagoValidado || '';
                    const badgeColorClass = pagoInfo.esHibrido
                      ? 'bg-teal-100 text-teal-800 dark:bg-teal-900/50 dark:text-teal-300'
                      : pagoInfo.metodoPagoCodigo === 'PUNTO_VENTA'
                        ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-300'
                        : pagoInfo.metodoPagoCodigo === 'EFECTIVO_USD' || pagoInfo.metodoPagoCodigo === 'EFECTIVO_BS'
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300'
                          : pagoInfo.metodoPagoCodigo === 'TDC'
                            ? 'bg-orange-100 text-orange-800 dark:bg-orange-900/50 dark:text-orange-300'
                            : pagoInfo.metodoPagoCodigo === 'ZELLE'
                              ? 'bg-purple-100 text-purple-800 dark:bg-purple-900/50 dark:text-purple-300'
                              : pagoInfo.metodoPagoCodigo === 'BINANCE'
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300'
                                : 'bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-300';

                    return (
                      <>
                        {p.moneda === 'ZELLE' ? (
                          <div className="bg-purple-50 dark:bg-purple-900/20 p-4 rounded-xl border border-purple-200 dark:border-purple-800 mb-4">
                            <div className="text-[10px] font-black text-purple-600 dark:text-purple-400 uppercase tracking-widest mb-1 flex items-center justify-between gap-2 flex-wrap">
                              <span>{p.esAbono ? 'Abono Vía Zelle' : 'Pago Vía Zelle'}</span>
                              {mostrarBadgeMetodo && etiquetaMetodo && (
                                <span className={`${badgeColorClass} px-2 py-0.5 rounded text-[9px] font-black uppercase`}>{etiquetaMetodo}</span>
                              )}
                            </div>
                            <div className="font-black text-purple-800 dark:text-purple-300 text-3xl">${(p.montoUsd || 0).toFixed(2)}</div>
                            {p.tasaValidacion && <div className="text-[11px] font-bold text-purple-600/80 dark:text-purple-300/80 mt-0.5">Tasa Validación: Bs. {p.tasaValidacion}</div>}

                            <div className="flex flex-wrap gap-2 mt-3">
                              {p.costoEnvio > 0 && <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-100 dark:bg-emerald-900/30 px-2.5 py-1 rounded-lg">Incluye Despacho: ${p.costoEnvio}</span>}
                              {p.sobranteUsd > 0 && <span className="text-xs font-bold text-purple-600 dark:text-purple-400 bg-purple-100 dark:bg-purple-900/30 px-2.5 py-1 rounded-lg">+ Sobrante: ${Number(p.sobranteUsd).toFixed(2)}</span>}
                              {p.faltanteUsd > 0 && <span className="text-xs font-bold text-red-600 dark:text-red-400 bg-red-100 dark:bg-red-900/30 px-2.5 py-1 rounded-lg">- Faltante: ${Number(p.faltanteUsd).toFixed(2)}</span>}
                            </div>
                          </div>
                        ) : p.moneda === 'BINANCE' ? (
                          <div className="bg-amber-50 dark:bg-amber-900/20 p-4 rounded-xl border border-amber-200 dark:border-amber-800 mb-4">
                            <div className="text-[10px] font-black text-amber-700 dark:text-amber-400 uppercase tracking-widest mb-1 flex items-center justify-between gap-2 flex-wrap">
                              <span>{p.esAbono ? 'Abono Vía Binance (USDT)' : 'Pago Vía Binance (USDT)'}</span>
                              {mostrarBadgeMetodo && etiquetaMetodo && (
                                <span className={`${badgeColorClass} px-2 py-0.5 rounded text-[9px] font-black uppercase`}>{etiquetaMetodo}</span>
                              )}
                            </div>
                            <div className="font-black text-amber-800 dark:text-amber-300 text-3xl">${(p.montoUsd || 0).toFixed(2)}</div>
                            {p.tasaValidacion && <div className="text-[11px] font-bold text-amber-700/80 dark:text-amber-300/80 mt-0.5">Tasa Validación: Bs. {p.tasaValidacion}</div>}

                            <div className="flex flex-wrap gap-2 mt-3">
                              {p.costoEnvio > 0 && <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-100 dark:bg-emerald-900/30 px-2.5 py-1 rounded-lg">Incluye Despacho: ${p.costoEnvio}</span>}
                              {p.sobranteUsd > 0 && <span className="text-xs font-bold text-purple-600 dark:text-purple-400 bg-purple-100 dark:bg-purple-900/30 px-2.5 py-1 rounded-lg">+ Sobrante: ${Number(p.sobranteUsd).toFixed(2)}</span>}
                              {p.faltanteUsd > 0 && <span className="text-xs font-bold text-red-600 dark:text-red-400 bg-red-100 dark:bg-red-900/30 px-2.5 py-1 rounded-lg">- Faltante: ${Number(p.faltanteUsd).toFixed(2)}</span>}
                            </div>
                          </div>
                        ) : (
                          <div className="bg-slate-50 dark:bg-slate-900/50 p-4 rounded-xl border border-slate-200 dark:border-slate-700 mb-4">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <div className="font-black text-slate-800 dark:text-slate-100 text-3xl">${(p.montoUsd || 0).toFixed(2)}</div>
                              {mostrarBadgeMetodo && etiquetaMetodo && (
                                <span className={`${badgeColorClass} px-2 py-0.5 rounded text-[9px] font-black uppercase`}>{etiquetaMetodo}</span>
                              )}
                            </div>
                            <div className="font-bold text-emerald-600 dark:text-emerald-400 text-lg mb-1">Bs. {(p.montoVes || 0).toFixed(2)}</div>
                            <div className="text-[11px] font-bold text-slate-500 mb-3">
                              Tasa Aplicada: Bs. {p.tasaAplicada || p.tasa || '-'}
                              {p.tasaValidacion && Number(p.tasaValidacion) !== Number(p.tasaAplicada || p.tasa || 0) && (
                                <span className="ml-2 text-sky-600 dark:text-sky-400">(Validado a Bs. {p.tasaValidacion})</span>
                              )}
                            </div>

                            <div className="flex flex-wrap gap-2">
                              {p.costoEnvio > 0 && <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/20 px-2.5 py-1 rounded-lg border border-emerald-200 dark:border-emerald-800">Despacho: ${p.costoEnvio}</span>}
                              {p.sobranteUsd > 0 && <span className="text-xs font-bold text-purple-600 dark:text-purple-400 bg-purple-50 dark:bg-purple-900/20 px-2.5 py-1 rounded-lg border border-purple-200">+ Sobrante: ${Number(p.sobranteUsd).toFixed(2)}</span>}
                              {p.faltanteUsd > 0 && <span className="text-xs font-bold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/20 px-2.5 py-1 rounded-lg border border-red-200">- Faltante: ${Number(p.faltanteUsd).toFixed(2)}</span>}
                              {p.descuentoGlobalAplicado > 0 && <span className="text-[10px] font-bold text-pink-600 bg-pink-50 px-2.5 py-1 rounded-lg border border-pink-200 dark:border-pink-800 dark:bg-pink-900/20">Campaña: {p.descuentoGlobalAplicado}%</span>}
                              {p.descuentoPorcentaje > 0 && <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200 dark:border-emerald-800 dark:bg-emerald-900/20">Asesor: {p.descuentoPorcentaje}%</span>}
                            </div>
                          </div>
                        )}

                        {(tieneDesg || difTotal) && (
                          <div className="mb-4 bg-teal-50/70 dark:bg-teal-900/20 p-3 rounded-xl border border-teal-200 dark:border-teal-800">
                            <div className="text-[10px] font-black uppercase text-teal-700 dark:text-teal-300 mb-2 flex items-center justify-between gap-2">
                              <span>{pagoInfo.esHibrido ? 'Desglose de Pago Híbrido' : `Pago Validado · ${etiquetaMetodo || 'Detalle'}`}</span>
                              {difTotal && (
                                <span className="bg-slate-900 text-white dark:bg-sky-600 px-2 py-0.5 rounded text-[10px]">
                                  Cobrado Real: ${pagoInfo.totalRecaudadoUsd.toFixed(2)}
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {pagoInfo.zelleUsd > 0 && <span className="text-[10px] font-bold text-purple-700 bg-purple-50 px-2 py-1 rounded border border-purple-200 shadow-sm">Zelle: ${round2(pagoInfo.zelleUsd).toFixed(2)}</span>}
                              {pagoInfo.binanceUsd > 0 && <span className="text-[10px] font-bold text-amber-800 bg-amber-50 px-2 py-1 rounded border border-amber-200 shadow-sm">Binance: ${round2(pagoInfo.binanceUsd).toFixed(2)}</span>}
                              {pagoInfo.pagoMovilBs > 0 && <span className="text-[10px] font-bold text-sky-800 bg-sky-50 px-2 py-1 rounded border border-sky-200 shadow-sm">Pago Móvil/Transf: Bs {round2(pagoInfo.pagoMovilBs).toLocaleString('es-VE', { minimumFractionDigits: 2 })}</span>}
                              {pagoInfo.puntoVentaBs > 0 && <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 px-2 py-1 rounded border border-indigo-200 shadow-sm">Punto de Venta: Bs {round2(pagoInfo.puntoVentaBs).toLocaleString('es-VE', { minimumFractionDigits: 2 })}</span>}
                              {pagoInfo.efectivoUsd > 0 && <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-1 rounded border border-emerald-200 shadow-sm">Divisas Efectivo: ${round2(pagoInfo.efectivoUsd).toFixed(2)}</span>}
                              {pagoInfo.efectivoBs > 0 && <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-1 rounded border border-emerald-200 shadow-sm">Efectivo Bs: Bs {round2(pagoInfo.efectivoBs).toLocaleString('es-VE', { minimumFractionDigits: 2 })}</span>}
                              {pagoInfo.tarjetaCreditoBs > 0 && (
                                <span className="text-[10px] font-bold text-orange-700 bg-orange-50 px-2 py-1 rounded border border-orange-200 shadow-sm">
                                  TDC (+15%): Bs {round2(pagoInfo.tarjetaCreditoBs).toLocaleString('es-VE', { minimumFractionDigits: 2 })}
                                  {pagoInfo.recargoTdcUsd > 0 && ` (+$${round2(pagoInfo.recargoTdcUsd).toFixed(2)} recargo)`}
                                </span>
                              )}
                              {pagoInfo.vueltoUsd > 0 && <span className="text-[10px] font-bold text-red-700 bg-red-50 px-2 py-1 rounded border border-red-200 shadow-sm">Vuelto Dado: -${round2(pagoInfo.vueltoUsd).toFixed(2)}</span>}
                              {pagoInfo.vueltoBs > 0 && <span className="text-[10px] font-bold text-red-700 bg-red-50 px-2 py-1 rounded border border-red-200 shadow-sm">Vuelto Dado: -Bs {round2(pagoInfo.vueltoBs).toLocaleString('es-VE', { minimumFractionDigits: 2 })}</span>}
                            </div>
                          </div>
                        )}
                      </>
                    );
                  })()}

                  <div className="text-xs font-bold text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 break-all mb-4">
                    <span className="text-slate-400 mr-1 block sm:inline">Ref:</span>{p.referencia}
                  </div>

                  <div className="flex flex-col gap-2">
                    {p.linkComprobantePago && <a href={p.linkComprobantePago} target="_blank" rel="noreferrer" className="text-xs text-sky-700 dark:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-900/30 p-2.5 rounded-xl font-bold flex items-center gap-2 transition-colors border border-sky-100 dark:border-sky-800/50"><FileText size={16} /> Capture (Cliente/Ventas)</a>}
                    {p.linkComprobanteAdmin && <a href={p.linkComprobanteAdmin} target="_blank" rel="noreferrer" className="text-xs text-purple-700 dark:text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-900/30 p-2.5 rounded-xl font-bold flex items-center gap-2 transition-colors border border-purple-100 dark:border-purple-800/50"><ImageIcon size={16} /> Extracto Banco (Admin)</a>}
                  </div>
                </div>

                <div className="lg:col-span-3 flex flex-col items-stretch justify-start mt-6 lg:mt-0 pt-6 lg:pt-0 border-t border-slate-100 dark:border-slate-700 lg:border-none h-full relative">

                  {esAdmin && p.status === 'Pendiente' && (
                    <div className="flex flex-col gap-3 w-full mt-auto">
                      <button onClick={() => abrirModalValidacion(p, false)} className="bg-sky-600 text-white py-3.5 rounded-xl font-black text-sm shadow-lg hover:bg-sky-700 hover:-translate-y-0.5 transition-all w-full uppercase tracking-wider">{p.esAbono ? 'Validar Abono' : 'Validar Pago'}</button>
                      <button onClick={() => rechazarPago(p)} className="bg-white dark:bg-slate-800 border-2 border-red-200 text-red-600 py-3 rounded-xl font-bold text-sm hover:bg-red-50 transition-colors w-full">Devolver a Ventas</button>
                    </div>
                  )}

                  {/* 📅 BOTÓN CAMBIAR FECHA DESPACHO */}
                  {esAdmin && p.status !== 'Anulado' && onCambiarFechaDespacho && (
                    <button
                      onClick={() => {
                        // Convertir DD/MM/YYYY -> YYYY-MM-DD para el input
                        let isoFecha = '';
                        if (p.fechaDespacho && p.fechaDespacho.includes('/')) {
                          const [dd, mm, yyyy] = p.fechaDespacho.split('/');
                          isoFecha = `${yyyy}-${mm}-${dd}`;
                        }
                        setModalFecha({ pedido: p, nuevaFecha: isoFecha });
                      }}
                      className="mb-3 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 dark:bg-indigo-900/20 dark:border-indigo-800 dark:text-indigo-400 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-colors shadow-sm w-full"
                    >
                      <CalendarDays size={14} /> Cambiar Fecha Entrega
                    </button>
                  )}

                  {/* 🔢 BOTÓN CAMBIAR N° / ORDEN DE ENTREGA (TIENDA Y DELIVERY) */}
                  {esAdmin && esRecep && !p.esAbono && p.status !== 'Anulado' && p.status !== 'Rechazado' && (
                    <button
                      type="button"
                      onClick={abrirOrdenDePedido}
                      className="mb-3 bg-purple-50 hover:bg-purple-100 border border-purple-200 text-purple-700 dark:bg-purple-900/20 dark:border-purple-800 dark:text-purple-300 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-colors shadow-sm w-full"
                    >
                      <ArrowUpDown size={14} /> Cambiar N° / Orden{numEntrega ? ` (#${numEntrega})` : ''}
                    </button>
                  )}

                  {vistaAdmin === 'historial' && esAdmin && ['Validado', 'Despachado'].includes(p.status) && !p.auditado && (
                    <button onClick={() => abrirModalValidacion(p, true)} className="mb-3 bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-700 dark:bg-amber-900/20 dark:border-amber-800 dark:text-amber-400 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-colors shadow-sm w-full">
                      <Edit3 size={16} /> Corregir Validación
                    </button>
                  )}

                  {vistaAdmin === 'historial' && esAdminSupremo && ['Validado', 'Despachado'].includes(p.status) && (
                    <button onClick={() => reversarValidacion(p)} className="mb-3 bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 dark:bg-red-900/20 dark:border-red-800 dark:text-red-400 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-colors shadow-sm w-full">
                      <RotateCcw size={16} /> {p.esAbono ? 'Reversar Validación Abono' : 'Reversar y Devolver Stock'}
                    </button>
                  )}

                  {p.status !== 'Pendiente' && p.notasAuditoria && p.notasAuditoria.length > 0 && (
                    <div className="mb-4 bg-amber-50 dark:bg-amber-900/10 p-3 rounded-xl border border-amber-200 dark:border-amber-800">
                      <span className="text-[10px] font-black text-amber-700 dark:text-amber-400 block mb-2 uppercase tracking-widest flex items-center gap-1"><MessageSquare size={12} /> Hilo de Comentarios:</span>
                      <div className="space-y-2">
                        {p.notasAuditoria.map((n, i) => (
                          <div key={i} className="text-[11px] text-amber-900 dark:text-amber-200 bg-white dark:bg-slate-800 p-2 rounded-lg shadow-sm border border-amber-100 dark:border-amber-800/50">
                            <div className="font-bold mb-0.5 opacity-80">{n.autor} <span className="font-normal text-[9px]">({new Date(n.fecha).toLocaleDateString()})</span>:</div>
                            <div className="italic leading-snug">"{n.texto}"</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {esAdmin && !esAuditor && p.status !== 'Pendiente' && p.status !== 'Anulado' && (
                    <button onClick={() => dejarComentarioComplementario(p)} className="mb-3 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border-2 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-colors shadow-sm w-full">
                      <MessageSquare size={16} /> Añadir Comentario
                    </button>
                  )}

                  {esAuditor && p.status !== 'Pendiente' && p.status !== 'Anulado' && (
                    <div className="flex flex-col gap-3 w-full mt-auto">
                      {!p.auditado && (
                        <button onClick={() => revisionRapida(p)} className="bg-emerald-50 hover:bg-emerald-100 border-2 border-emerald-200 text-emerald-700 py-3 rounded-xl font-black text-xs flex items-center justify-center gap-2 transition-colors shadow-sm"><CheckCircle size={18} /> Aprobación Rápida</button>
                      )}
                      <button onClick={() => marcarAuditoriaConNota(p)} className="bg-white hover:bg-slate-50 border-2 border-slate-200 text-slate-600 py-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-colors shadow-sm">
                        <MessageSquare size={16} /> {p.notasAuditoria?.length > 0 ? 'Responder / Añadir Nota' : 'Revisar con Nota'}
                      </button>
                    </div>
                  )}

                  {p.auditado && p.status !== 'Anulado' && (
                    <div className="bg-emerald-50 dark:bg-emerald-900/20 border-2 border-emerald-200 dark:border-emerald-800/50 text-emerald-700 dark:text-emerald-400 font-black text-sm uppercase tracking-widest flex items-center justify-center gap-2 py-4 rounded-2xl shadow-sm mt-4"><ShieldCheck size={20} /> Auditado</div>
                  )}

                  {vistaAdmin === 'historial' && !p.auditado && p.status !== 'Anulado' && (
                    <div className="text-[10px] font-black uppercase text-amber-600 bg-amber-50 dark:bg-amber-900/20 px-3 py-1.5 rounded-lg flex items-center justify-center gap-1 w-full lg:w-max mt-4 border border-amber-200"><AlertTriangle size={14} /> Sin Auditar</div>
                  )}

                  {vistaAdmin === 'historial' && esAdminSupremo && p.status !== 'Anulado' && (
                    <button onClick={() => anularPedido(p)} className="mt-4 pt-4 text-slate-400 hover:text-red-500 text-[11px] font-bold flex items-center justify-center gap-1 opacity-60 hover:opacity-100 transition-opacity uppercase tracking-widest border-t border-slate-100 dark:border-slate-700"><Ban size={14} /> Anular Orden (Sin borrar historial)</button>
                  )}
                </div>
              </div>
              );
            })}
          </div>
        )}

        {vistaAdmin === 'auditoria' && (
          <div className="space-y-6 animate-in fade-in">
            {diasAuditoria.map(dia => (
              <div key={dia.fecha} className="bg-slate-50 dark:bg-slate-800/50 p-6 rounded-2xl border border-slate-200 dark:border-slate-700">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-4 gap-3">
                  <h3 className="font-black text-lg flex items-center gap-2"><CalendarDays className="text-sky-600" /> {dia.fecha}</h3>
                  {dia.fallas === 0 && dia.auditados === dia.total ? (
                    <span className="bg-emerald-100 text-emerald-700 px-3 py-1 rounded-full text-xs font-black uppercase flex items-center gap-1"><CheckCircle size={14} /> Día Perfecto</span>
                  ) : dia.fallas > 0 ? (
                    <span className="bg-red-100 text-red-700 px-3 py-1 rounded-full text-xs font-black uppercase flex items-center gap-1"><AlertTriangle size={14} /> {dia.fallas} Fallas Detectadas</span>
                  ) : (
                    <span className="bg-amber-100 text-amber-700 px-3 py-1 rounded-full text-xs font-black uppercase flex items-center gap-1"><Clock size={14} /> Auditoría Pendiente ({dia.auditados}/{dia.total})</span>
                  )}
                </div>

                <div className="space-y-3">
                  {dia.pedidos.filter(p => p.notasAuditoria?.length > 0 || p.faltanteUsd > 0 || p.sobranteUsd > 0 || p.status === 'Rechazado' || p.status === 'Anulado').map(p => (
                    <div key={p.id} className="text-sm bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-100 dark:border-slate-800">
                      <div className="font-bold flex items-center justify-between">
                        <span className={p.status === 'Anulado' ? 'line-through text-slate-400' : ''}>{p.clienteNombre}</span>
                        <span className={`text-[10px] px-2 py-0.5 rounded uppercase ${p.status === 'Anulado' ? 'bg-slate-200 text-slate-600' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'}`}>{p.status}</span>
                      </div>
                      <div className="mt-2 space-y-1">
                        {p.sobranteUsd > 0 && <div className="text-xs text-purple-600 font-bold">• Sobrante reportado: ${p.sobranteUsd}</div>}
                        {p.faltanteUsd > 0 && <div className="text-xs text-red-600 font-bold">• Faltante reportado: ${p.faltanteUsd}</div>}
                        {p.status === 'Anulado' && <div className="text-xs text-slate-600 font-bold mt-2 p-2 bg-slate-100 rounded">Motivo Anulación: {p.motivoAnulacion}</div>}
                        {p.notasAuditoria?.map((n, i) => (
                          <div key={i} className="text-xs text-amber-600 mt-1 italic">- Nota ({n.autor}): "{n.texto}"</div>
                        ))}
                      </div>
                    </div>
                  ))}
                  {dia.pedidos.filter(p => p.notasAuditoria?.length > 0 || p.faltanteUsd > 0 || p.sobranteUsd > 0 || p.status === 'Rechazado' || p.status === 'Anulado').length === 0 && (
                    <div className="text-xs text-slate-500 italic">No se detectaron notas ni anomalías financieras en los pedidos de este día.</div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 👩‍💼 PANEL DE GESTIÓN DE ASESORAS */}
        {vistaAdmin === 'historial' && esAdminSupremo && onRenombrarAsesora && pedidos.length > 0 && (() => {
          const asesoras = [...new Set(pedidos.filter(p => p.asesora).map(p => p.asesora.trim()))].sort();
          return asesoras.length > 0 ? (
            <div className="mt-8 bg-white dark:bg-slate-800 p-6 rounded-[2rem] border border-slate-200 dark:border-slate-700 shadow-sm">
              <h3 className="text-lg font-black text-slate-700 dark:text-slate-200 mb-4 flex items-center gap-2">
                <Eye size={20} className="text-sky-600" /> Gestión de Asesoras Registradas
              </h3>
              <p className="text-xs text-slate-400 mb-4">Renombra una asesora en todos los pedidos cargados en pantalla. Para afectar pedidos históricos, carga el rango de fechas deseado primero.</p>
              <div className="flex flex-wrap gap-2">
                {asesoras.map(asesora => (
                  <button
                    key={asesora}
                    onClick={() => setModalAsesora({ nombreAntiguo: asesora, nombreNuevo: asesora })}
                    className="bg-sky-50 dark:bg-sky-900/20 hover:bg-sky-100 dark:hover:bg-sky-900/40 border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-400 px-4 py-2 rounded-xl font-bold text-sm transition-colors flex items-center gap-2 group"
                  >
                    {asesora}
                    <Edit3 size={12} className="opacity-0 group-hover:opacity-100 transition-opacity" />
                  </button>
                ))}
              </div>
            </div>
          ) : null;
        })()}
      </div>

      {modalValidacion && (() => {
        const pedidoM = modalValidacion.pedido;
        const montoPedidoUsd = parseNumero(pedidoM.montoUsd);
        const tasaModal = parseNumero(modalValidacion.tasaValidacion);
        const tasaHoy = parseNumero(config?.tasaDia);
        const equivPedidoBs = tasaModal > 0 ? montoPedidoUsd * tasaModal : 0;
        const resumenLive = calcularResumenHibrido({
          montoPedidoUsd,
          tasa: tasaModal,
          zelleUsd: modalValidacion.montoZelleUsd,
          binanceUsd: modalValidacion.montoBinanceUsd,
          efectivoUsd: modalValidacion.montoEfectivoUsd,
          vueltoUsd: modalValidacion.vueltoUsd,
          pagoMovilBs: modalValidacion.montoPagoMovilBs,
          puntoVentaBs: modalValidacion.montoPuntoVentaBs,
          tarjetaCreditoBs: modalValidacion.montoTarjetaCreditoBs,
          efectivoBs: modalValidacion.montoEfectivoBs,
          vueltoBs: modalValidacion.vueltoBs
        });
        const tdcLive = calcularDesgloseTdc(modalValidacion.montoTarjetaCreditoBs, tasaModal);

        return (
          <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-[100] flex items-center justify-center p-4 animate-in fade-in">
            <div className="bg-white dark:bg-slate-800 rounded-3xl w-full max-w-2xl overflow-hidden shadow-2xl animate-in zoom-in-95 border border-slate-200 dark:border-slate-700">
              <div className="p-5 sm:p-6 border-b border-slate-100 dark:border-slate-700 flex justify-between items-center bg-slate-50 dark:bg-slate-900/50">
                <h3 className="text-xl font-black text-slate-800 dark:text-slate-100 flex items-center gap-2"><CheckCircle className="text-sky-600" /> {modalValidacion.isEdit ? 'Corregir Validación' : 'Confirmar Pago'}</h3>
                <button onClick={() => setModalValidacion(null)} className="p-2 text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-full transition-colors"><X size={20} /></button>
              </div>
              <div className="p-5 sm:p-6 max-h-[82vh] overflow-y-auto space-y-5">
                {/* Resumen del Pedido */}
                <div className="bg-[#f0f4f8] dark:bg-slate-900 p-4 rounded-2xl flex flex-col sm:flex-row justify-between sm:items-center gap-3 border border-slate-200 dark:border-slate-700">
                  <div>
                    <div className="text-[10px] font-bold text-slate-500 uppercase tracking-widest flex items-center gap-2">
                      <span>Cliente</span>
                      <span className="bg-sky-100 dark:bg-sky-900/40 text-sky-700 dark:text-sky-300 px-2 py-0.5 rounded">{pedidoM.tipoDespacho || 'Nacional'}</span>
                      <span className={`px-2 py-0.5 rounded ${pedidoM.moneda === 'ZELLE' ? 'bg-purple-100 text-purple-700' : pedidoM.moneda === 'BINANCE' ? 'bg-amber-100 text-amber-800' : 'bg-slate-200 text-slate-700'}`}>{pedidoM.moneda || 'USD'}</span>
                    </div>
                    <div className="font-bold text-slate-800 dark:text-slate-200 text-base mt-0.5">{pedidoM.clienteNombre}</div>
                  </div>
                  <div className="sm:text-right">
                    <div className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">Monto del Pedido</div>
                    <div className="text-2xl font-black text-emerald-600 dark:text-emerald-400">${montoPedidoUsd.toFixed(2)}</div>
                    {tasaModal > 0 && (
                      <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                        Equiv: Bs. {equivPedidoBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                    )}
                  </div>
                </div>

                {/* Tasa de Cambio Editable para Validación */}
                <div className="bg-sky-50/70 dark:bg-sky-900/20 p-3.5 rounded-2xl border border-sky-200 dark:border-sky-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <label className="text-[10px] font-black uppercase text-sky-800 dark:text-sky-300 block">Tasa de Validación (Bs/$)</label>
                    <p className="text-[11px] text-sky-700/80 dark:text-sky-400 font-medium">Usada para convertir pagos o diferencias en Bs (editable si pagó con otra tasa).</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      type="number"
                      step="0.01"
                      value={modalValidacion.tasaValidacion}
                      onChange={e => setModalValidacion(p => ({ ...p, tasaValidacion: e.target.value }))}
                      className="w-28 border-2 border-sky-300 dark:border-sky-700 bg-white dark:bg-slate-900 dark:text-white px-3 py-2 rounded-xl font-black text-sm outline-none focus:border-sky-500 text-right"
                      placeholder="Bs/$"
                    />
                    {tasaHoy > 0 && Math.abs(tasaModal - tasaHoy) > 0.001 && (
                      <button
                        type="button"
                        onClick={() => setModalValidacion(p => ({ ...p, tasaValidacion: tasaHoy.toString() }))}
                        className="text-[10px] font-black bg-sky-600 hover:bg-sky-700 text-white px-2.5 py-2 rounded-xl whitespace-nowrap transition-colors"
                      >
                        Hoy ({tasaHoy})
                      </button>
                    )}
                  </div>
                </div>

                {/* Selector de Modo de Validación */}
                <div className="grid grid-cols-2 gap-2 bg-slate-100 dark:bg-slate-900 p-1.5 rounded-2xl border border-slate-200 dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => setModalValidacion(p => ({ ...p, modoPago: 'simple' }))}
                    className={`py-2.5 px-3 rounded-xl text-xs font-black uppercase tracking-wider transition-all ${modalValidacion.modoPago === 'simple' ? 'bg-white dark:bg-slate-700 text-sky-700 dark:text-sky-300 shadow-sm' : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'}`}
                  >
                    Pago Único (1 método)
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalValidacion(p => ({ ...p, modoPago: 'hibrido' }))}
                    className={`py-2.5 px-3 rounded-xl text-xs font-black uppercase tracking-wider transition-all ${modalValidacion.modoPago === 'hibrido' ? 'bg-teal-600 text-white shadow-sm' : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'}`}
                  >
                    Pago Híbrido / Combinado
                  </button>
                </div>

                {modalValidacion.modoPago === 'hibrido' ? (
                  <div className="space-y-4 animate-in fade-in">
                    {/* Grupo USD / Divisas Digitales */}
                    <div className="bg-purple-50/70 dark:bg-purple-900/15 p-4 rounded-2xl border border-purple-200 dark:border-purple-800/70">
                      <label className="text-[10px] font-black uppercase text-purple-700 dark:text-purple-300 block mb-3 tracking-wider">Pagos en Divisas ($ / USDT)</label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 ml-1">Zelle ($)</span>
                          <input type="number" step="0.01" value={modalValidacion.montoZelleUsd} onChange={e => setModalValidacion(p => ({ ...p, montoZelleUsd: e.target.value }))} className="w-full border-2 border-purple-200 dark:border-purple-800 bg-white dark:bg-slate-900 dark:text-white p-2.5 rounded-xl outline-none focus:border-purple-500 font-bold text-sm" placeholder="0.00" />
                        </div>
                        <div>
                          <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 ml-1">Binance / USDT ($)</span>
                          <input type="number" step="0.01" value={modalValidacion.montoBinanceUsd} onChange={e => setModalValidacion(p => ({ ...p, montoBinanceUsd: e.target.value }))} className="w-full border-2 border-amber-200 dark:border-amber-800 bg-white dark:bg-slate-900 dark:text-white p-2.5 rounded-xl outline-none focus:border-amber-500 font-bold text-sm" placeholder="0.00" />
                        </div>
                        <div>
                          <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 ml-1">Efectivo ($)</span>
                          <input type="number" step="0.01" value={modalValidacion.montoEfectivoUsd} onChange={e => setModalValidacion(p => ({ ...p, montoEfectivoUsd: e.target.value }))} className="w-full border-2 border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 dark:text-white p-2.5 rounded-xl outline-none focus:border-emerald-500 font-bold text-sm" placeholder="0.00" />
                        </div>
                        <div>
                          <span className="text-[10px] font-bold text-red-500 ml-1">Vuelto Dado ($)</span>
                          <input type="number" step="0.01" value={modalValidacion.vueltoUsd} onChange={e => setModalValidacion(p => ({ ...p, vueltoUsd: e.target.value }))} className="w-full border-2 border-red-200 dark:border-red-800 bg-white dark:bg-slate-900 dark:text-white p-2.5 rounded-xl outline-none focus:border-red-500 font-bold text-sm" placeholder="0.00" />
                        </div>
                      </div>
                    </div>

                    {/* Grupo Bolívares (Bs) */}
                    <div className="bg-emerald-50/70 dark:bg-emerald-900/15 p-4 rounded-2xl border border-emerald-200 dark:border-emerald-800/70">
                      <label className="text-[10px] font-black uppercase text-emerald-700 dark:text-emerald-300 block mb-3 tracking-wider">Pagos en Bolívares (Bs)</label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 ml-1">Pago Móvil / Transf. (Bs)</span>
                          <input type="number" step="0.01" value={modalValidacion.montoPagoMovilBs} onChange={e => setModalValidacion(p => ({ ...p, montoPagoMovilBs: e.target.value }))} className="w-full border-2 border-sky-200 dark:border-sky-800 bg-white dark:bg-slate-900 dark:text-white p-2.5 rounded-xl outline-none focus:border-sky-500 font-bold text-sm" placeholder="0.00" />
                        </div>
                        <div>
                          <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 ml-1">Punto de Venta Normal (Bs)</span>
                          <input type="number" step="0.01" value={modalValidacion.montoPuntoVentaBs} onChange={e => setModalValidacion(p => ({ ...p, montoPuntoVentaBs: e.target.value }))} className="w-full border-2 border-indigo-200 dark:border-indigo-800 bg-white dark:bg-slate-900 dark:text-white p-2.5 rounded-xl outline-none focus:border-indigo-500 font-bold text-sm" placeholder="0.00" />
                        </div>
                        <div>
                          <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 ml-1">Efectivo (Bs)</span>
                          <input type="number" step="0.01" value={modalValidacion.montoEfectivoBs} onChange={e => setModalValidacion(p => ({ ...p, montoEfectivoBs: e.target.value }))} className="w-full border-2 border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 dark:text-white p-2.5 rounded-xl outline-none focus:border-emerald-500 font-bold text-sm" placeholder="0.00" />
                        </div>
                        <div>
                          <span className="text-[10px] font-bold text-red-500 ml-1">Vuelto Dado Pago Móvil (Bs)</span>
                          <input type="number" step="0.01" value={modalValidacion.vueltoBs} onChange={e => setModalValidacion(p => ({ ...p, vueltoBs: e.target.value }))} className="w-full border-2 border-red-200 dark:border-red-800 bg-white dark:bg-slate-900 dark:text-white p-2.5 rounded-xl outline-none focus:border-red-500 font-bold text-sm" placeholder="0.00" />
                        </div>
                        <div className="sm:col-span-2">
                          <span className="text-[10px] font-bold text-orange-600 dark:text-orange-400 ml-1">Tarjeta de Crédito (+15% ya incluido en el total cobrado) (Bs)</span>
                          <input type="number" step="0.01" value={modalValidacion.montoTarjetaCreditoBs} onChange={e => setModalValidacion(p => ({ ...p, montoTarjetaCreditoBs: e.target.value }))} className="w-full border-2 border-orange-300 dark:border-orange-800 bg-white dark:bg-slate-900 dark:text-white p-2.5 rounded-xl outline-none focus:border-orange-500 font-bold text-sm" placeholder="Total pasado por el punto (ej: 5750.00)" />
                          {tdcLive.totalBs > 0 && (
                            <div className="mt-1.5 text-[11px] font-bold text-orange-800 dark:text-orange-300 bg-orange-100/70 dark:bg-orange-900/30 px-3 py-1.5 rounded-lg flex flex-wrap justify-between gap-2">
                              <span>Base sin 15%: Bs {tdcLive.baseBs.toLocaleString('es-VE', { minimumFractionDigits: 2 })} (${tdcLive.baseUsd.toFixed(2)})</span>
                              <span>Recargo 15%: +Bs {tdcLive.recargoBs.toLocaleString('es-VE', { minimumFractionDigits: 2 })} (+${tdcLive.recargoUsd.toFixed(2)})</span>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Botones rápidos para completar faltante */}
                    {resumenLive.faltantePorCubrirUsd > 0 && tasaModal > 0 && (
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => setModalValidacion(p => ({
                            ...p,
                            montoPagoMovilBs: round2(parseNumero(p.montoPagoMovilBs) + resumenLive.faltantePorCubrirBs).toString()
                          }))}
                          className="text-[11px] font-black bg-sky-100 hover:bg-sky-200 dark:bg-sky-900/40 dark:hover:bg-sky-900/60 text-sky-800 dark:text-sky-300 px-3 py-2 rounded-xl border border-sky-200 dark:border-sky-800 transition-colors"
                        >
                          + Completar en Pago Móvil (Bs {resumenLive.faltantePorCubrirBs.toLocaleString('es-VE', { minimumFractionDigits: 2 })})
                        </button>
                        <button
                          type="button"
                          onClick={() => setModalValidacion(p => ({
                            ...p,
                            montoTarjetaCreditoBs: round2(parseNumero(p.montoTarjetaCreditoBs) + resumenLive.faltanteConTdcBs).toString()
                          }))}
                          className="text-[11px] font-black bg-orange-100 hover:bg-orange-200 dark:bg-orange-900/40 dark:hover:bg-orange-900/60 text-orange-800 dark:text-orange-300 px-3 py-2 rounded-xl border border-orange-200 dark:border-orange-800 transition-colors"
                        >
                          + Completar con TDC +15% (Bs {resumenLive.faltanteConTdcBs.toLocaleString('es-VE', { minimumFractionDigits: 2 })})
                        </button>
                      </div>
                    )}

                    {/* Calculadora en Vivo */}
                    <div className={`p-4 rounded-2xl border-2 space-y-2 ${resumenLive.faltanteUsd > 0 ? 'bg-red-50/70 dark:bg-red-900/20 border-red-300 dark:border-red-800' : resumenLive.sobranteUsd > 0 ? 'bg-purple-50/70 dark:bg-purple-900/20 border-purple-300 dark:border-purple-800' : 'bg-emerald-50/70 dark:bg-emerald-900/20 border-emerald-300 dark:border-emerald-800'}`}>
                      <div className="flex justify-between items-center text-xs font-bold text-slate-600 dark:text-slate-300">
                        <span>Base cubierta hacia el pedido (sin recargo TDC):</span>
                        <span className="font-black text-slate-900 dark:text-white">${resumenLive.basePagadaUsd.toFixed(2)} / ${montoPedidoUsd.toFixed(2)}</span>
                      </div>
                      {resumenLive.recargoTdcUsd > 0 && (
                        <div className="flex justify-between items-center text-xs font-bold text-orange-700 dark:text-orange-300">
                          <span>Recargo Tarjeta de Crédito (+15%):</span>
                          <span>+${resumenLive.recargoTdcUsd.toFixed(2)} (Bs {round2(resumenLive.recargoTdcBs).toLocaleString('es-VE', { minimumFractionDigits: 2 })})</span>
                        </div>
                      )}
                      <div className="flex justify-between items-center text-sm font-black pt-2 border-t border-slate-200/70 dark:border-slate-700">
                        <span className="text-slate-800 dark:text-slate-100">Total Real a Reportes:</span>
                        <span className="text-lg text-slate-900 dark:text-white">${resumenLive.totalRecaudadoUsd.toFixed(2)}</span>
                      </div>
                      {resumenLive.hayAlgunPago && (() => {
                        const detLive = detectarMetodoPagoResumen({ ...resumenLive, moneda: pedidoM.moneda });
                        return (
                          <div className="flex justify-between items-center text-[11px] font-bold text-slate-600 dark:text-slate-300">
                            <span>Se registrará como:</span>
                            <span className={`px-2 py-0.5 rounded uppercase text-[10px] font-black ${detLive.esHibrido ? 'bg-teal-100 text-teal-800 dark:bg-teal-900/50 dark:text-teal-300' : 'bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-300'}`}>
                              {detLive.metodoPagoLabel} ({detLive.canalesActivos} {detLive.canalesActivos === 1 ? 'método' : 'métodos'})
                            </span>
                          </div>
                        );
                      })()}
                      <div className="pt-1">
                        {resumenLive.faltanteUsd > 0 ? (
                          <div className="text-xs font-black text-red-700 dark:text-red-300">
                            ⚠️ Faltante calculado automáticamente: -${resumenLive.faltanteUsd.toFixed(2)} {tasaModal > 0 ? `(Bs ${round2(resumenLive.faltanteUsd * tasaModal).toLocaleString('es-VE', { minimumFractionDigits: 2 })})` : ''}
                          </div>
                        ) : resumenLive.sobranteUsd > 0 ? (
                          <div className="text-xs font-black text-purple-700 dark:text-purple-300">
                            💜 Sobrante calculado automáticamente: +${resumenLive.sobranteUsd.toFixed(2)} {tasaModal > 0 ? `(Bs ${round2(resumenLive.sobranteUsd * tasaModal).toLocaleString('es-VE', { minimumFractionDigits: 2 })})` : ''}
                          </div>
                        ) : (
                          <div className="text-xs font-black text-emerald-700 dark:text-emerald-300">
                            ✅ Pago Exacto — Cuadra al 100% con el pedido.
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  (() => {
                    const previewUnico = construirPagoUnico({
                      metodo: modalValidacion.metodoPagoUnico || 'PAGO_MOVIL',
                      montoPedidoUsd,
                      tasa: tasaModal,
                      tipoDiferencia: modalValidacion.tipoDiferencia,
                      montoDiferencia: modalValidacion.montoDiferencia,
                      monedaDiferencia: modalValidacion.monedaDiferencia
                    });
                    const resUnico = previewUnico.resumen;

                    return (
                      <div className="space-y-4 animate-in fade-in">
                        {/* Selector del Método Exacto Recibido */}
                        <div className="bg-white dark:bg-slate-900/60 p-4 rounded-2xl border-2 border-sky-200 dark:border-sky-800/70 space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <label className="text-[10px] font-black uppercase text-sky-800 dark:text-sky-300 tracking-wider">
                              ¿Cómo se recibió este pago? (Separación exacta de ingresos)
                            </label>
                            <span className="text-[10px] font-black bg-sky-100 dark:bg-sky-900/50 text-sky-700 dark:text-sky-300 px-2 py-0.5 rounded uppercase">
                              {previewUnico.metodoPagoLabel}
                            </span>
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                            {METODOS_PAGO_UNICOS.map((m) => {
                              const activo = (modalValidacion.metodoPagoUnico || 'PAGO_MOVIL') === m.codigo;
                              return (
                                <button
                                  key={m.codigo}
                                  type="button"
                                  onClick={() => setModalValidacion((p) => ({ ...p, metodoPagoUnico: m.codigo }))}
                                  className={`p-2.5 rounded-xl border-2 text-left transition-all text-xs font-black ${
                                    activo
                                      ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
                                      : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-sky-400'
                                  }`}
                                >
                                  <div>{m.corto}</div>
                                  <div className={`text-[9px] font-bold mt-0.5 ${activo ? 'text-sky-100' : 'text-slate-400'}`}>
                                    {m.moneda === 'USD' ? 'Divisas ($)' : 'Bolívares (Bs)'}
                                  </div>
                                </button>
                              );
                            })}
                          </div>

                          {/* Vista previa del monto que entra al canal elegido */}
                          <div className="bg-slate-50 dark:bg-slate-800/80 p-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs flex flex-wrap justify-between items-center gap-2">
                            <span className="font-bold text-slate-600 dark:text-slate-300">
                              Ingresará en <strong className="text-slate-900 dark:text-white">{previewUnico.metodoPagoLabel}</strong>:
                            </span>
                            <span className="font-black text-emerald-700 dark:text-emerald-400 text-sm">
                              {['ZELLE', 'BINANCE', 'EFECTIVO_USD'].includes(modalValidacion.metodoPagoUnico)
                                ? `$${round2(resUnico.zelleUsd + resUnico.binanceUsd + resUnico.efectivoUsd).toFixed(2)}`
                                : `Bs. ${round2(resUnico.ventasVesBruto).toLocaleString('es-VE', { minimumFractionDigits: 2 })}`}
                              {resUnico.recargoTdcUsd > 0 && (
                                <span className="ml-2 text-orange-600 dark:text-orange-400 text-[11px]">
                                  (incl. +15%: +${round2(resUnico.recargoTdcUsd).toFixed(2)})
                                </span>
                              )}
                            </span>
                          </div>
                        </div>

                        <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3">
                          <label className="text-[10px] font-black uppercase text-slate-500 dark:text-slate-400 block">¿Diferencia en el pago? (Sobrante/Faltante)</label>
                          <div className="flex flex-wrap sm:flex-nowrap gap-3">
                            <label className={`flex-1 flex items-center justify-center gap-2 p-2.5 rounded-xl border-2 cursor-pointer font-bold text-xs transition-colors ${modalValidacion.tipoDiferencia === 'ninguno' ? 'bg-sky-50 border-sky-500 text-sky-700 dark:bg-sky-900/30 dark:border-sky-500 dark:text-sky-300' : 'bg-white border-slate-200 text-slate-500 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-400'}`}>
                              <input type="radio" className="hidden" checked={modalValidacion.tipoDiferencia === 'ninguno'} onChange={() => setModalValidacion(p => ({ ...p, tipoDiferencia: 'ninguno' }))} />
                              Pago Exacto
                            </label>
                            <label className={`flex-1 flex items-center justify-center gap-2 p-2.5 rounded-xl border-2 cursor-pointer font-bold text-xs transition-colors ${modalValidacion.tipoDiferencia === 'sobrante' ? 'bg-purple-50 border-purple-500 text-purple-700 dark:bg-purple-900/30 dark:border-purple-500 dark:text-purple-300' : 'bg-white border-slate-200 text-slate-500 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-400'}`}>
                              <input type="radio" className="hidden" checked={modalValidacion.tipoDiferencia === 'sobrante'} onChange={() => setModalValidacion(p => ({ ...p, tipoDiferencia: 'sobrante' }))} />
                              Sobrante
                            </label>
                            <label className={`flex-1 flex items-center justify-center gap-2 p-2.5 rounded-xl border-2 cursor-pointer font-bold text-xs transition-colors ${modalValidacion.tipoDiferencia === 'faltante' ? 'bg-red-50 border-red-500 text-red-700 dark:bg-red-900/30 dark:border-red-500 dark:text-red-300' : 'bg-white border-slate-200 text-slate-500 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-400'}`}>
                              <input type="radio" className="hidden" checked={modalValidacion.tipoDiferencia === 'faltante'} onChange={() => setModalValidacion(p => ({ ...p, tipoDiferencia: 'faltante' }))} />
                              Faltante
                            </label>
                          </div>

                          {modalValidacion.tipoDiferencia !== 'ninguno' && (
                            <div className="space-y-2 animate-in fade-in slide-in-from-top-2">
                              <div className="flex gap-3">
                                <input type="number" step="0.01" value={modalValidacion.montoDiferencia} onChange={e => setModalValidacion(prev => ({ ...prev, montoDiferencia: e.target.value }))} className="w-full border-2 border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-800 dark:text-white p-3 rounded-xl outline-none focus:border-sky-500 font-bold" placeholder="Monto (Ej: 5.50)" />
                                <select value={modalValidacion.monedaDiferencia} onChange={e => setModalValidacion(prev => ({ ...prev, monedaDiferencia: e.target.value }))} className="w-32 border-2 border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-800 dark:text-white p-3 rounded-xl outline-none focus:border-sky-500 font-bold">
                                  <option value="USD">$ USD</option>
                                  <option value="VES">Bs (VES)</option>
                                </select>
                              </div>
                              {parseNumero(modalValidacion.montoDiferencia) > 0 && (
                                <div className="text-xs font-bold text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 flex justify-between items-center">
                                  <span>Total Real a Reportes:</span>
                                  <span className="font-black text-slate-900 dark:text-white">${resUnico.totalRecaudadoUsd.toFixed(2)}</span>
                                </div>
                              )}
                            </div>
                          )}

                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            💡 Si el cliente combinó <strong>2 o más métodos de pago</strong> (o se entregó vuelto), usa la pestaña <strong>Pago Híbrido / Combinado</strong>.
                          </p>
                        </div>
                      </div>
                    );
                  })()
                )}

                <div>
                  <label className="text-[10px] font-black uppercase text-slate-500 dark:text-slate-400 mb-1.5 ml-1 flex items-center justify-between">
                    <span>Extracto Bancario (Recomendado)</span>
                    <span className="text-sky-600 dark:text-sky-400 font-black tracking-widest bg-sky-50 dark:bg-sky-900 px-2 py-1 rounded">Ctrl+V</span>
                  </label>

                  <div
                    className="border-2 border-dashed border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-900/10 hover:bg-sky-100 dark:hover:bg-sky-900/20 transition-colors rounded-2xl p-6 text-center cursor-pointer relative"
                    onPaste={handlePasteComprobante}
                    onClick={() => document.getElementById('file-admin-upload')?.click()}
                  >
                    {modalValidacion.previewUrl ? (
                      <img src={modalValidacion.previewUrl} className="max-h-48 mx-auto rounded-lg shadow-sm" alt="Preview" />
                    ) : (
                      <div className="text-sky-700 dark:text-sky-400 text-center flex flex-col items-center justify-center p-6 border-2 border-dashed border-sky-200 dark:border-sky-800/50 rounded-2xl bg-slate-50/50 dark:bg-slate-900/30">
                        <ImageIcon size={32} className="text-sky-500 mb-2" />
                        <div className="font-bold text-xs">Sin Comprobante Adjunto</div>
                        <div className="text-[10px] text-slate-400 mt-1">Haz clic, arrastra o pega una imagen del extracto bancario</div>
                      </div>
                    )}
                    <input type="file" accept="image/*" className="hidden" id="file-admin-upload" onClick={(e) => e.stopPropagation()} onChange={(e) => {
                      if (e.target.files[0]) {
                        setModalValidacion(prev => ({ ...prev, file: e.target.files[0], previewUrl: URL.createObjectURL(e.target.files[0]) }))
                      }
                    }} />
                  </div>
                </div>

                <button onClick={procesarValidacionDefinitiva} disabled={modalValidacion.subiendo} className="w-full bg-[#003366] hover:bg-[#002244] dark:bg-sky-600 dark:hover:bg-sky-700 text-white font-black py-4 rounded-xl shadow-xl transition-transform hover:-translate-y-0.5 disabled:opacity-50 flex items-center justify-center gap-2 uppercase tracking-widest">
                  {modalValidacion.subiendo ? <><Loader2 className="animate-spin" /> Guardando...</> : (modalValidacion.isEdit ? 'Guardar Cambios' : (modalValidacion.pedido?.esAbono ? 'Validar Abono' : 'Aprobar y Descontar'))}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ===== MODAL CAMBIO DE FECHA DE DESPACHO ===== */}
      {modalFecha && (
        <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-[100] flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-white dark:bg-slate-800 rounded-3xl w-full max-w-sm shadow-2xl border border-slate-200 dark:border-slate-700 animate-in zoom-in-95">
            <div className="p-6 border-b border-slate-100 dark:border-slate-700 flex justify-between items-center bg-indigo-50 dark:bg-indigo-900/20 rounded-t-3xl">
              <h3 className="text-lg font-black text-indigo-800 dark:text-indigo-300 flex items-center gap-2">
                <CalendarDays size={20} /> Cambiar Fecha de Entrega
              </h3>
              <button onClick={() => setModalFecha(null)} className="p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-full transition-colors">
                <X size={18} />
              </button>
            </div>
            <div className="p-6">
              <div className="bg-slate-50 dark:bg-slate-900/50 rounded-xl p-3 mb-5 border border-slate-100 dark:border-slate-700">
                <div className="text-[10px] font-bold text-slate-400 uppercase mb-0.5">Pedido</div>
                <div className="font-bold text-slate-800 dark:text-slate-200">{modalFecha.pedido.clienteNombre}</div>
                <div className="text-xs text-slate-500 mt-0.5">Fecha actual: <span className="font-bold">{modalFecha.pedido.fechaDespacho || 'Sin asignar'}</span></div>
              </div>
              <label className="text-[10px] font-black uppercase text-slate-500 block mb-2">Nueva Fecha de Entrega</label>
              <input
                type="date"
                value={modalFecha.nuevaFecha}
                onChange={e => setModalFecha(prev => ({ ...prev, nuevaFecha: e.target.value }))}
                className="w-full p-3 border-2 border-indigo-200 dark:border-indigo-800 rounded-xl bg-white dark:bg-slate-900 text-indigo-800 dark:text-indigo-300 font-bold outline-none focus:border-indigo-500 text-sm mb-5"
              />
              <div className="flex gap-3">
                <button
                  onClick={() => setModalFecha(null)}
                  className="flex-1 py-3 rounded-xl border-2 border-slate-200 dark:border-slate-700 font-bold text-sm text-slate-500 hover:bg-slate-50 transition-colors"
                >
                  Cancelar
                </button>
                <button
                  disabled={!modalFecha.nuevaFecha || guardandoFecha}
                  onClick={async () => {
                    if (!modalFecha.nuevaFecha) return;
                    setGuardandoFecha(true);
                    // Convertir YYYY-MM-DD -> DD/MM/YYYY
                    const [yyyy, mm, dd] = modalFecha.nuevaFecha.split('-');
                    const fechaStr = `${dd}/${mm}/${yyyy}`;
                    const ok = await onCambiarFechaDespacho(modalFecha.pedido.id, fechaStr);
                    setGuardandoFecha(false);
                    if (ok) {
                      dialogs.alert(`Fecha de entrega actualizada a ${fechaStr} correctamente.`, 'Fecha Actualizada');
                      setModalFecha(null);
                    } else {
                      dialogs.alert('Error al guardar la nueva fecha. Verifica tu conexión.', 'Error');
                    }
                  }}
                  className="flex-1 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-sm disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
                >
                  {guardandoFecha ? <><Loader2 size={16} className="animate-spin" /> Guardando...</> : 'Confirmar Cambio'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===== MODAL RENOMBRAR ASESORA ===== */}
      {modalAsesora && (
        <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-[100] flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-white dark:bg-slate-800 rounded-3xl w-full max-w-sm shadow-2xl border border-slate-200 dark:border-slate-700 animate-in zoom-in-95">
            <div className="p-6 border-b border-slate-100 dark:border-slate-700 flex justify-between items-center bg-sky-50 dark:bg-sky-900/20 rounded-t-3xl">
              <h3 className="text-lg font-black text-sky-800 dark:text-sky-300 flex items-center gap-2">
                <Edit3 size={18} /> Renombrar Asesora
              </h3>
              <button onClick={() => setModalAsesora(null)} className="p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-full transition-colors">
                <X size={18} />
              </button>
            </div>
            <div className="p-6">
              <div className="bg-slate-50 dark:bg-slate-900/50 rounded-xl p-3 mb-4 border border-slate-100 dark:border-slate-700">
                <div className="text-[10px] font-bold text-slate-400 uppercase mb-0.5">Nombre actual</div>
                <div className="font-bold text-slate-800 dark:text-slate-200">{modalAsesora.nombreAntiguo}</div>
                <div className="text-[10px] text-slate-400 mt-1">
                  Afecta {pedidos.filter(p => p.asesora?.trim().toLowerCase() === modalAsesora.nombreAntiguo.trim().toLowerCase()).length} pedidos cargados en pantalla.
                </div>
              </div>
              <label className="text-[10px] font-black uppercase text-slate-500 block mb-2">Nuevo Nombre</label>
              <input
                type="text"
                value={modalAsesora.nombreNuevo}
                onChange={e => setModalAsesora(prev => ({ ...prev, nombreNuevo: e.target.value }))}
                className="w-full p-3 border-2 border-sky-200 dark:border-sky-800 rounded-xl bg-white dark:bg-slate-900 font-bold outline-none focus:border-sky-500 text-sm mb-5 dark:text-white"
                placeholder="Escribe el nuevo nombre..."
              />
              <div className="flex gap-3">
                <button
                  onClick={() => setModalAsesora(null)}
                  className="flex-1 py-3 rounded-xl border-2 border-slate-200 dark:border-slate-700 font-bold text-sm text-slate-500 hover:bg-slate-50 transition-colors"
                >
                  Cancelar
                </button>
                <button
                  disabled={!modalAsesora.nombreNuevo.trim() || modalAsesora.nombreNuevo === modalAsesora.nombreAntiguo || renombrando}
                  onClick={async () => {
                    setRenombrando(true);
                    const count = await onRenombrarAsesora(modalAsesora.nombreAntiguo, modalAsesora.nombreNuevo.trim());
                    setRenombrando(false);
                    if (count > 0) {
                      dialogs.alert(`Se renombraron ${count} pedidos exitosamente. Nombre: "${modalAsesora.nombreNuevo.trim()}"`, 'Renombre Exitoso');
                      setModalAsesora(null);
                    } else if (count === 0) {
                      dialogs.alert('No se encontraron pedidos con esa asesora en los datos cargados.', 'Sin cambios');
                    } else {
                      dialogs.alert('Error al renombrar. Verifica tu conexión.', 'Error');
                    }
                  }}
                  className="flex-1 py-3 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-black text-sm disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
                >
                  {renombrando ? <><Loader2 size={16} className="animate-spin" /> Renombrando...</> : 'Aplicar Cambio'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* 🔢 MODAL REORDENAR ENTREGAS TIENDA / DELIVERY */}
      {esAdmin && modalOrdenEntregas && (
        <Suspense fallback={null}>
          <ModalOrdenarEntregas
            isOpen={Boolean(modalOrdenEntregas)}
            onClose={() => setModalOrdenEntregas(null)}
            pedidos={pedidos}
            fechaInicialIso={modalOrdenEntregas.fechaIso}
            tipoInicial={modalOrdenEntregas.tipo}
            pedidoDestacadoId={modalOrdenEntregas.pedidoId}
            incluirPendientesInicial={modalOrdenEntregas.incluirPendientes}
            db={db}
            appId={appId}
            perfil={perfil}
            loggear={loggear}
            dialogs={dialogs}
          />
        </Suspense>
      )}
    </div>
  );
}