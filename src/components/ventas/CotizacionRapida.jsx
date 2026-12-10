import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  Search,
  X,
  Plus,
  Minus,
  Trash2,
  Copy,
  Check,
  MessageCircle,
  ShoppingCart,
  Calculator,
  SlidersHorizontal,
  RotateCcw,
  AlertTriangle,
  Percent,
  Package,
  Clock,
  FileText,
  Eye,
  Bike,
  Truck,
  Save,
  Bookmark,
  FilePlus2,
  UserCheck,
  UserSearch,
  Database,
  Loader2,
  MapPin
} from 'lucide-react';
import {
  DEFAULT_MENSAJE_VALIDEZ,
  AGENCIAS_ENVIO,
  normalizeSearchText,
  roundTwo,
  formatBs,
  formatUsd,
  calcularCotizacion,
  generarTextoCotizacion
} from '../../utils/cotizacion';
import {
  MAX_COTIZACIONES_GUARDADAS,
  cargarBorradoresCotizacion,
  guardarBorradorCotizacion,
  eliminarBorradorCotizacion
} from '../../utils/cotizacionStorage';
import {
  agruparClientesDesdePedidos,
  filtrarClientesLocal,
  buscarPedidosClienteEnFirebase,
  limpiarCampoContacto
} from '../../utils/clientes';
import { ROLES } from '../../config/constants';
import { DEFAULT_ZONAS_DELIVERY } from '../../utils/zonasDelivery';
import SelectorZonaDelivery from './SelectorZonaDelivery';

function renderWhatsAppLine(line, lineIdx) {
  if (!line) return <div key={lineIdx} className="h-3" />;
  const parts = line.split(/(\*[^*]+\*)/g);
  return (
    <div key={lineIdx} className="leading-relaxed break-words">
      {parts.map((part, idx) => {
        if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
          return (
            <strong key={idx} className="font-extrabold">
              {part.slice(1, -1)}
            </strong>
          );
        }
        return <React.Fragment key={idx}>{part}</React.Fragment>;
      })}
    </div>
  );
}

export default function CotizacionRapida({
  catalogo = [],
  stock = {},
  config = {},
  zonasDelivery = DEFAULT_ZONAS_DELIVERY,
  perfil,
  loggear,
  pedidos = [],
  db,
  appId,
  tasaActualizadaHoy = true,
  isGlobalDiscountActive = false,
  globalDiscountPercent = 0,
  dialogs,
  onPasarAVenta,
  onPedidosHistoricosEncontrados,
  borradoresRefreshKey = 0
}) {
  const esAdmin = perfil?.role === ROLES.ADMIN;

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('Todos');
  const [itemsSeleccionados, setItemsSeleccionados] = useState([]);
  const [descuentoExtra, setDescuentoExtra] = useState('');
  const [tipoEnvio, setTipoEnvio] = useState('ninguno'); // 'ninguno' | 'delivery' | 'nacional'
  const [agenciaEnvio, setAgenciaEnvio] = useState('');
  const [costoEnvio, setCostoEnvio] = useState('');
  const [zonaDelivery, setZonaDelivery] = useState(null);
  const [mensajeValidez, setMensajeValidez] = useState(DEFAULT_MENSAJE_VALIDEZ);
  const [mostrarOpciones, setMostrarOpciones] = useState(false);
  const [vistaPreviaModo, setVistaPreviaModo] = useState('whatsapp'); // 'whatsapp' | 'texto'
  const [copiado, setCopiado] = useState(false);

  // Borradores guardados en localStorage (máx 10)
  const [borradores, setBorradores] = useState(() => cargarBorradoresCotizacion());
  const [cotizacionActivaId, setCotizacionActivaId] = useState(null);
  const [etiquetaBorrador, setEtiquetaBorrador] = useState('');
  const [guardadoOk, setGuardadoOk] = useState(false);

  // Cliente vinculado para precarga rápida al pasar a Venta
  const [clienteSeleccionado, setClienteSeleccionado] = useState(null);
  const [busquedaCliente, setBusquedaCliente] = useState('');
  const [mostrarDropdownCliente, setMostrarDropdownCliente] = useState(false);
  const [buscandoClienteFb, setBuscandoClienteFb] = useState(false);
  const [avisoClienteFb, setAvisoClienteFb] = useState('');
  const [pedidosExtraLocal, setPedidosExtraLocal] = useState([]);

  const copyTimeoutRef = useRef(null);
  const saveTimeoutRef = useRef(null);

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
      if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    };
  }, []);

  // Sincronizar si PanelVentas eliminó un borrador al cerrar el pedido
  useEffect(() => {
    if (borradoresRefreshKey <= 0) return;
    const actualizados = cargarBorradoresCotizacion();
    setBorradores(actualizados);
    if (cotizacionActivaId && !actualizados.some((b) => b.id === cotizacionActivaId)) {
      setCotizacionActivaId(null);
      setEtiquetaBorrador('');
      setClienteSeleccionado(null);
      setItemsSeleccionados([]);
      setDescuentoExtra('');
      setTipoEnvio('ninguno');
      setAgenciaEnvio('');
      setCostoEnvio('');
      setZonaDelivery(null);
      setMensajeValidez(DEFAULT_MENSAJE_VALIDEZ);
    }
  }, [borradoresRefreshKey, cotizacionActivaId]);

  const clientesCRM = useMemo(() => {
    if (pedidosExtraLocal.length === 0) return agruparClientesDesdePedidos(pedidos);
    const map = new Map();
    pedidos.forEach((p) => map.set(p.id, p));
    pedidosExtraLocal.forEach((p) => {
      if (!map.has(p.id)) map.set(p.id, p);
    });
    return agruparClientesDesdePedidos(Array.from(map.values()));
  }, [pedidos, pedidosExtraLocal]);

  const sugerenciasClientes = useMemo(() => {
    if (!busquedaCliente.trim()) return [];
    return filtrarClientesLocal(clientesCRM, busquedaCliente).slice(0, 6);
  }, [clientesCRM, busquedaCliente]);

  const tasaSistema =
    parseFloat(String(config?.tasaDia ?? '').replace(',', '.')) || 0;

  // Mapa rápido de precios actuales del catálogo (con descuento global si aplica)
  const preciosCatalogoMap = useMemo(() => {
    const map = {};
    catalogo.forEach((cat) => {
      (cat.productos || []).forEach((prod) => {
        (prod.presentaciones || []).forEach((pres, idx) => {
          const key = `${prod.nombre}|${pres}`;
          const precioBase =
            prod.precios && prod.precios[idx] !== undefined
              ? parseFloat(prod.precios[idx]) || 0
              : 0;
          const precioVigente = isGlobalDiscountActive
            ? roundTwo(precioBase * (1 - globalDiscountPercent / 100))
            : roundTwo(precioBase);
          map[key] = { precioBase, precioVigente };
        });
      });
    });
    return map;
  }, [catalogo, isGlobalDiscountActive, globalDiscountPercent]);

  const categoriasDisponibles = useMemo(() => {
    return [
      'Todos',
      ...catalogo
        .filter((c) => c.categoria !== 'Complementos Automáticos')
        .map((c) => c.categoria)
    ];
  }, [catalogo]);

  const catalogFiltered = useMemo(() => {
    const term = normalizeSearchText(searchTerm);

    return catalogo
      .filter((c) => c.categoria !== 'Complementos Automáticos')
      .filter((c) => selectedCategory === 'Todos' || c.categoria === selectedCategory)
      .map((cat) => {
        const catMatches = term && normalizeSearchText(cat.categoria).includes(term);

        const productos = (cat.productos || [])
          .map((prod) => {
            const prodMatches = !term || catMatches || normalizeSearchText(prod.nombre).includes(term);
            const presentacionesFiltradas = (prod.presentaciones || [])
              .map((pres, idx) => ({
                pres,
                idx,
                precioBase:
                  prod.precios && prod.precios[idx] !== undefined
                    ? parseFloat(prod.precios[idx]) || 0
                    : 0
              }))
              .filter(({ pres }) => {
                if (prodMatches) return true;
                return normalizeSearchText(`${prod.nombre} ${pres}`).includes(term);
              });

            return { ...prod, presentacionesFiltradas };
          })
          .filter((prod) => prod.presentacionesFiltradas.length > 0);

        return { ...cat, productos };
      })
      .filter((cat) => cat.productos.length > 0);
  }, [catalogo, searchTerm, selectedCategory]);

  const cantidadesPorKey = useMemo(() => {
    const map = {};
    itemsSeleccionados.forEach((item) => {
      map[item.key] = item.cantidad;
    });
    return map;
  }, [itemsSeleccionados]);

  const actualizarCantidad = (prodNombre, pres, delta) => {
    const key = `${prodNombre}|${pres}`;
    setItemsSeleccionados((prev) => {
      const idx = prev.findIndex((i) => i.key === key);
      if (idx === -1) {
        if (delta <= 0) return prev;
        return [
          ...prev,
          {
            key,
            nombre: prodNombre,
            presentacion: pres,
            cantidad: delta,
            precioCustom: null
          }
        ];
      }

      const nuevaCantidad = prev[idx].cantidad + delta;
      if (nuevaCantidad <= 0) {
        return prev.filter((i) => i.key !== key);
      }

      const copia = [...prev];
      copia[idx] = { ...copia[idx], cantidad: nuevaCantidad };
      return copia;
    });
  };

  const cambiarCantidadDirecta = (key, rawVal) => {
    const parsed = parseInt(rawVal, 10);
    if (rawVal === '') {
      setItemsSeleccionados((prev) =>
        prev.map((i) => (i.key === key ? { ...i, cantidad: 0 } : i))
      );
      return;
    }
    if (isNaN(parsed) || parsed < 0) return;
    setItemsSeleccionados((prev) =>
      prev.map((i) => (i.key === key ? { ...i, cantidad: parsed } : i))
    );
  };

  const limpiarCantidadCero = (key) => {
    setItemsSeleccionados((prev) => prev.filter((i) => !(i.key === key && i.cantidad <= 0)));
  };

  const eliminarItem = (key) => {
    setItemsSeleccionados((prev) => prev.filter((i) => i.key !== key));
  };

  const cambiarPrecioCustom = (key, valor) => {
    setItemsSeleccionados((prev) =>
      prev.map((i) =>
        i.key === key ? { ...i, precioCustom: valor === '' ? null : valor } : i
      )
    );
  };

  const limpiarCotizacion = () => {
    setItemsSeleccionados([]);
    setDescuentoExtra('');
    setTipoEnvio('ninguno');
    setAgenciaEnvio('');
    setCostoEnvio('');
    setZonaDelivery(null);
    setMensajeValidez(DEFAULT_MENSAJE_VALIDEZ);
    setCopiado(false);
    setCotizacionActivaId(null);
    setEtiquetaBorrador('');
    setClienteSeleccionado(null);
    setBusquedaCliente('');
    setAvisoClienteFb('');
  };

  const seleccionarClienteCRM = (c) => {
    const dirLimpia = limpiarCampoContacto(c.direccion, ['No especificada']);
    const ciLimpia = limpiarCampoContacto(c.cedula, ['S/N']);
    const tlfLimpio = limpiarCampoContacto(c.telefono, ['S/N']);

    setClienteSeleccionado({
      nombre: c.nombre || '',
      cedula: ciLimpia,
      telefono: tlfLimpio,
      direccion: dirLimpia,
      courier: c.courier || '',
      tipoDespacho: c.tipoDespacho || 'Nacional'
    });
    if (!etiquetaBorrador.trim() && c.nombre) {
      setEtiquetaBorrador(c.nombre);
    }
    if (tipoEnvio === 'nacional' && !agenciaEnvio && c.courier && AGENCIAS_ENVIO.includes(c.courier)) {
      setAgenciaEnvio(c.courier);
    }
    setBusquedaCliente('');
    setMostrarDropdownCliente(false);
    setAvisoClienteFb('');
  };

  const buscarClienteEnFirebaseCot = async (modoAmplio = false) => {
    const term = busquedaCliente.trim();
    if (term.length < 2 || !db || !appId || buscandoClienteFb) return;
    setBuscandoClienteFb(true);
    setAvisoClienteFb('');
    try {
      const haceNoventa = Date.now() - 90 * 24 * 60 * 60 * 1000;
      const res = await buscarPedidosClienteEnFirebase({
        db,
        appId,
        termino: term,
        modoAmplio,
        fechaCorteMs: haceNoventa
      });

      if (res.pedidos.length > 0) {
        if (onPedidosHistoricosEncontrados) {
          onPedidosHistoricosEncontrados(res.pedidos);
        } else {
          setPedidosExtraLocal((prev) => {
            const ids = new Set(prev.map((x) => x.id));
            return [...prev, ...res.pedidos.filter((x) => !ids.has(x.id))];
          });
        }
        setMostrarDropdownCliente(true);
        setAvisoClienteFb(`✓ Se encontraron ${res.pedidos.length} pedido(s) en el historial de Firebase.`);
      } else {
        setAvisoClienteFb(
          modoAmplio
            ? `No se encontraron registros previos para "${term}" en Firebase.`
            : `Sin coincidencia exacta por prefijo para "${term}". Puedes probar búsqueda amplia.`
        );
      }
    } catch (e) {
      console.error('Error buscando cliente en Firebase desde cotización:', e);
      setAvisoClienteFb('Error consultando Firebase. Verifica tu conexión.');
    } finally {
      setBuscandoClienteFb(false);
    }
  };

  const handleGuardarBorrador = () => {
    if (itemsSeleccionados.length === 0 && !clienteSeleccionado) {
      if (dialogs) {
        dialogs.alert(
          'Agrega al menos un producto o selecciona un cliente antes de guardar la cotización.',
          'Cotización Vacía'
        );
      }
      return;
    }

    const nombreBorrador =
      etiquetaBorrador.trim() ||
      clienteSeleccionado?.nombre ||
      `Cotización #${borradores.length + 1}`;

    const res = guardarBorradorCotizacion({
      id: cotizacionActivaId,
      etiqueta: nombreBorrador,
      cliente: clienteSeleccionado,
      items: itemsSeleccionados,
      descuentoExtra,
      tipoEnvio,
      agenciaEnvio,
      costoEnvio,
      zonaDelivery: tipoEnvio === 'delivery' ? zonaDelivery : null,
      mensajeValidez
    });

    if (!res.ok) {
      if (res.error === 'limit_reached' && dialogs) {
        dialogs.alert(
          `Ya tienes el máximo de ${MAX_COTIZACIONES_GUARDADAS} cotizaciones guardadas para mantener ligero el navegador.\n\nElimina alguna cotización antigua o actualiza una existente.`,
          'Límite de Borradores (10/10)'
        );
      } else if (dialogs) {
        dialogs.alert('No se pudo guardar la cotización en el navegador.', 'Error de Almacenamiento');
      }
      return;
    }

    setBorradores(res.lista);
    setCotizacionActivaId(res.guardado.id);
    setEtiquetaBorrador(res.guardado.etiqueta);
    setGuardadoOk(true);
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = setTimeout(() => setGuardadoOk(false), 2200);
  };

  const cargarBorradorParaEditar = (borrador) => {
    if (!borrador) return;
    setCotizacionActivaId(borrador.id);
    setEtiquetaBorrador(borrador.etiqueta || '');
    setClienteSeleccionado(borrador.cliente || null);
    setItemsSeleccionados(borrador.items || []);
    setDescuentoExtra(borrador.descuentoExtra || '');
    setTipoEnvio(borrador.tipoEnvio || 'ninguno');
    setAgenciaEnvio(borrador.agenciaEnvio || '');
    setCostoEnvio(borrador.costoEnvio || '');
    setZonaDelivery(borrador.zonaDelivery || null);
    setMensajeValidez(
      borrador.mensajeValidez !== undefined ? borrador.mensajeValidez : DEFAULT_MENSAJE_VALIDEZ
    );
    setBusquedaCliente('');
    setAvisoClienteFb('');
    setCopiado(false);
  };

  const handleEliminarBorrador = (id, e) => {
    if (e) e.stopPropagation();
    const res = eliminarBorradorCotizacion(id);
    setBorradores(res.lista);
    if (cotizacionActivaId === id) {
      setCotizacionActivaId(null);
      setEtiquetaBorrador('');
    }
  };

  const calcularTotalBorradorUsd = (b) => {
    const itemsCalc = (b.items || []).map((item) => {
      const infoPrecio = preciosCatalogoMap[item.key] || { precioVigente: 0 };
      const precioUnitario =
        item.precioCustom !== null && item.precioCustom !== ''
          ? parseFloat(String(item.precioCustom).replace(',', '.')) || 0
          : infoPrecio.precioVigente;
      return { ...item, precioUnitario };
    });
    return calcularCotizacion({
      items: itemsCalc,
      tasa: tasaSistema,
      descuentoPorcentaje: parseFloat(String(b.descuentoExtra || '').replace(',', '.')) || 0,
      tipoEnvio: b.tipoEnvio || 'ninguno',
      costoEnvio: parseFloat(String(b.costoEnvio || '').replace(',', '.')) || 0
    }).totalUsd;
  };

  const itemsParaCalculo = useMemo(() => {
    return itemsSeleccionados.map((item) => {
      const infoPrecio = preciosCatalogoMap[item.key] || { precioBase: 0, precioVigente: 0 };
      const precioUnitario =
        item.precioCustom !== null && item.precioCustom !== ''
          ? parseFloat(String(item.precioCustom).replace(',', '.')) || 0
          : infoPrecio.precioVigente;

      return {
        ...item,
        precioCatalogo: infoPrecio.precioVigente,
        precioUnitario
      };
    });
  }, [itemsSeleccionados, preciosCatalogoMap]);

  const resumen = useMemo(() => {
    return calcularCotizacion({
      items: itemsParaCalculo,
      tasa: tasaSistema,
      descuentoPorcentaje: parseFloat(String(descuentoExtra).replace(',', '.')) || 0,
      tipoEnvio,
      costoEnvio: parseFloat(String(costoEnvio).replace(',', '.')) || 0
    });
  }, [itemsParaCalculo, tasaSistema, descuentoExtra, tipoEnvio, costoEnvio]);

  const textoCotizacion = useMemo(() => {
    return generarTextoCotizacion({
      items: itemsParaCalculo,
      tasa: tasaSistema,
      descuentoPorcentaje: parseFloat(String(descuentoExtra).replace(',', '.')) || 0,
      tipoEnvio,
      agenciaEnvio,
      costoEnvio: parseFloat(String(costoEnvio).replace(',', '.')) || 0,
      mensajeValidez
    });
  }, [itemsParaCalculo, tasaSistema, descuentoExtra, tipoEnvio, agenciaEnvio, costoEnvio, mensajeValidez]);

  const totalUnidades = useMemo(
    () => itemsSeleccionados.reduce((acc, item) => acc + (item.cantidad || 0), 0),
    [itemsSeleccionados]
  );

  const copiarCotizacion = async () => {
    if (!textoCotizacion) return;

    let copiadoExito = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(textoCotizacion);
        copiadoExito = true;
      }
    } catch {
      copiadoExito = false;
    }

    if (!copiadoExito) {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = textoCotizacion;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        textarea.setSelectionRange(0, textarea.value.length);
        copiadoExito = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        copiadoExito = false;
      }
    }

    if (copiadoExito) {
      setCopiado(true);
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
      copyTimeoutRef.current = setTimeout(() => setCopiado(false), 2500);
    } else if (dialogs) {
      dialogs.alert(
        `No se pudo copiar automáticamente. Copia este texto manualmente:\n\n${textoCotizacion}`,
        'Copiar Cotización'
      );
    }
  };

  const abrirWhatsApp = () => {
    if (!textoCotizacion) return;
    let cleanPhone = String(clienteSeleccionado?.telefono || '').replace(/\D/g, '');
    if (cleanPhone.startsWith('0')) cleanPhone = cleanPhone.substring(1);
    if (cleanPhone && !cleanPhone.startsWith('58')) cleanPhone = `58${cleanPhone}`;
    const baseUrl = cleanPhone ? `https://wa.me/${cleanPhone}` : 'https://wa.me/';
    const url = `${baseUrl}?text=${encodeURIComponent(textoCotizacion)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handlePasarAVenta = () => {
    if (!onPasarAVenta || resumen.lineas.length === 0) return;

    const carritoObj = {};
    const preciosPersonalizados = {};
    const lineasTexto = [];

    resumen.lineas.forEach((item) => {
      carritoObj[item.key] = item.cantidad;
      if (item.precioCustom !== null && item.precioCustom !== '') {
        const precioParaVenta =
          isGlobalDiscountActive && globalDiscountPercent > 0 && globalDiscountPercent < 100
            ? roundTwo(item.precioUnitario / (1 - globalDiscountPercent / 100))
            : item.precioUnitario;
        preciosPersonalizados[item.key] = String(precioParaVenta);
      }
      lineasTexto.push(
        `- ${item.cantidad}x ${item.nombre} (${item.presentacion}) ${
          item.precioUnitario > 0 ? `[$${item.precioUnitario.toFixed(2)} c/u]` : ''
        }`.trim()
      );
    });

    onPasarAVenta({
      carritoObj,
      preciosPersonalizados,
      productos: lineasTexto.join('\n'),
      descuentoPorcentaje: resumen.descuentoPorcentaje > 0 ? String(resumen.descuentoPorcentaje) : '0',
      tipoEnvio: resumen.tipoEnvio,
      agenciaEnvio: agenciaEnvio || clienteSeleccionado?.courier || '',
      costoEnvio: resumen.costoEnvio > 0 ? String(resumen.costoEnvio) : '',
      zonaDelivery: resumen.tipoEnvio === 'delivery' ? zonaDelivery : null,
      cliente: clienteSeleccionado,
      cotizacionId: cotizacionActivaId
    });
  };

  const getStockInfo = (key) => {
    const val = stock?.[key];
    if (val && typeof val === 'object') {
      return {
        esDual: true,
        envios: Number(val.envios) || 0,
        recepcion: Number(val.recepcion) || 0
      };
    }
    return {
      esDual: false,
      total: Number(val) || 0
    };
  };

  const horaActual = new Date().toLocaleTimeString('es-VE', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });

  const tieneOpcionesActivas =
    (parseFloat(descuentoExtra) || 0) > 0 ||
    mensajeValidez.trim() !== DEFAULT_MENSAJE_VALIDEZ;

  return (
    <div className="animate-in fade-in duration-300 space-y-6">
      {/* Encabezado con Tasa del Sistema */}
      <div className="bg-gradient-to-r from-[#003366] to-sky-800 dark:from-slate-900 dark:to-sky-950 text-white p-5 md:p-6 rounded-3xl shadow-md border border-sky-400/20 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="p-3 rounded-2xl bg-white/10 border border-white/15 shrink-0">
            <Calculator size={24} className="text-sky-300" />
          </div>
          <div>
            <h2 className="text-lg md:text-xl font-black tracking-tight flex items-center gap-2 flex-wrap">
              Cotización Rápida para WhatsApp
              {isGlobalDiscountActive && (
                <span className="text-[10px] font-black uppercase tracking-wider bg-emerald-500/25 text-emerald-200 border border-emerald-400/40 px-2.5 py-0.5 rounded-full inline-flex items-center gap-1">
                  <Percent size={11} /> Campaña {globalDiscountPercent}% OFF
                </span>
              )}
            </h2>
            <p className="text-xs md:text-sm text-sky-100/80 font-medium mt-0.5">
              Toca los productos para sumarlos y copia el presupuesto formateado listo para WhatsApp.
            </p>
          </div>
        </div>

        <div className="bg-white/10 backdrop-blur-sm border border-white/20 rounded-2xl px-4 py-3 flex items-center gap-3 w-full md:w-auto justify-between md:justify-start shrink-0">
          <div>
            <div className="text-[10px] font-black uppercase tracking-widest text-sky-200/80">
              Tasa del Día (Sistema)
            </div>
            <div className="text-xl font-black tracking-tight">
              {tasaSistema > 0 ? `${formatBs(tasaSistema)} Bs/$` : 'Sin tasa'}
            </div>
          </div>
          {tasaActualizadaHoy ? (
            <span className="text-[10px] font-black uppercase tracking-wider bg-emerald-500/20 text-emerald-200 border border-emerald-400/30 px-2.5 py-1 rounded-xl">
              Al día
            </span>
          ) : (
            <span
              className="text-[10px] font-black uppercase tracking-wider bg-amber-500/25 text-amber-200 border border-amber-400/40 px-2.5 py-1 rounded-xl inline-flex items-center gap-1"
              title="Administración aún no ha actualizado la tasa de hoy. Se usa la última registrada."
            >
              <AlertTriangle size={12} /> Sin actualizar hoy
            </span>
          )}
        </div>
      </div>

      {/* Barra de Cotizaciones Guardadas (hasta 10 borradores compactos en localStorage) */}
      <div className="bg-white dark:bg-slate-800 p-4 md:p-5 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-sm space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <Bookmark size={16} className="text-sky-600 dark:text-sky-400 shrink-0" />
            <span className="text-xs font-black uppercase tracking-wider text-slate-800 dark:text-slate-100">
              Borradores Guardados
            </span>
            <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
              borradores.length >= MAX_COTIZACIONES_GUARDADAS
                ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                : 'bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300'
            }`}>
              {borradores.length} / {MAX_COTIZACIONES_GUARDADAS}
            </span>
            {cotizacionActivaId && (
              <span className="text-[10px] font-black uppercase bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 px-2 py-0.5 rounded-full">
                Editando borrador
              </span>
            )}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full lg:w-auto">
            <input
              type="text"
              maxLength={60}
              value={etiquetaBorrador}
              onChange={(e) => setEtiquetaBorrador(e.target.value)}
              placeholder="Nombre / nota del borrador (ej: María)"
              className="flex-1 sm:w-56 px-3 py-2 rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold text-slate-800 dark:text-slate-100 outline-none focus:border-sky-500 transition-colors"
            />
            <button
              type="button"
              onClick={handleGuardarBorrador}
              disabled={itemsSeleccionados.length === 0 && !clienteSeleccionado}
              className={`px-3.5 py-2 rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all shadow-sm disabled:opacity-40 whitespace-nowrap ${
                guardadoOk
                  ? 'bg-emerald-600 text-white'
                  : 'bg-sky-600 hover:bg-sky-700 text-white'
              }`}
            >
              {guardadoOk ? (
                <>
                  <Check size={14} /> ¡Guardado!
                </>
              ) : (
                <>
                  <Save size={14} /> {cotizacionActivaId ? 'Actualizar' : 'Guardar Borrador'}
                </>
              )}
            </button>
            <button
              type="button"
              onClick={limpiarCotizacion}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1 transition-colors whitespace-nowrap"
              title="Iniciar una nueva cotización en blanco sin borrar tus borradores guardados"
            >
              <FilePlus2 size={14} /> Nueva
            </button>
          </div>
        </div>

        {borradores.length === 0 ? (
          <p className="text-xs text-slate-400 dark:text-slate-500 font-medium">
            Aún no tienes cotizaciones guardadas. Guarda hasta {MAX_COTIZACIONES_GUARDADAS} presupuestos pendientes para retomarlos y editarlos sin perder tu avance.
          </p>
        ) : (
          <div className="flex gap-2.5 overflow-x-auto pb-1 scrollbar-hide">
            {borradores.map((b) => {
              const activa = b.id === cotizacionActivaId;
              const totalUsdB = calcularTotalBorradorUsd(b);
              const cantItems = (b.items || []).reduce((acc, it) => acc + (it.cantidad || 0), 0);
              const horaTxt = new Date(b.updatedAt || Date.now()).toLocaleTimeString('es-VE', {
                hour: '2-digit',
                minute: '2-digit',
                hour12: true
              });

              return (
                <div
                  key={b.id}
                  onClick={() => cargarBorradorParaEditar(b)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      cargarBorradorParaEditar(b);
                    }
                  }}
                  className={`min-w-[185px] max-w-[230px] shrink-0 p-3 rounded-2xl border-2 cursor-pointer transition-all text-left relative group ${
                    activa
                      ? 'border-sky-500 bg-sky-50/90 dark:bg-sky-900/30 shadow-sm'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 hover:border-sky-300 dark:hover:border-sky-700'
                  }`}
                >
                  <button
                    type="button"
                    onClick={(e) => handleEliminarBorrador(b.id, e)}
                    title="Eliminar borrador"
                    aria-label="Eliminar borrador"
                    className="absolute top-2 right-2 p-1 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30 transition-colors"
                  >
                    <X size={13} />
                  </button>

                  <div className="pr-5 font-black text-xs text-slate-800 dark:text-slate-100 truncate flex items-center gap-1">
                    {b.cliente && <UserCheck size={12} className="text-emerald-600 dark:text-emerald-400 shrink-0" />}
                    <span className="truncate">{b.etiqueta}</span>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-[11px] font-bold">
                    <span className="text-emerald-600 dark:text-emerald-400 font-black">
                      ${formatUsd(totalUsdB)}
                    </span>
                    <span className="text-slate-400">
                      {cantItems} {cantItems === 1 ? 'ud.' : 'uds.'} · {horaTxt}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Cuerpo 2 Columnas */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* COLUMNA IZQUIERDA: Selector Rápido de Productos */}
        <div className="xl:col-span-7 bg-slate-50 dark:bg-slate-900/50 p-4 md:p-5 rounded-3xl border border-slate-200 dark:border-slate-700 space-y-4">
          {/* Buscador + Categorías */}
          <div className="space-y-3">
            <div className="relative">
              <Search
                size={18}
                className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
              />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar producto o presentación (ej: Cirugía Chocolate 1000ml)..."
                className="w-full pl-11 pr-10 py-3.5 rounded-2xl bg-white dark:bg-slate-800 border-2 border-slate-200 dark:border-slate-700 focus:border-sky-500 outline-none text-sm font-bold text-slate-800 dark:text-slate-100 shadow-sm transition-colors"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
                  aria-label="Limpiar búsqueda"
                >
                  <X size={16} />
                </button>
              )}
            </div>

            <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">
              {categoriasDisponibles.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-black whitespace-nowrap transition-all ${
                    selectedCategory === cat
                      ? 'bg-sky-600 text-white shadow-sm'
                      : 'bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700 hover:border-sky-300 dark:hover:border-sky-700'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {/* Lista de Productos */}
          <div className="max-h-[620px] overflow-y-auto pr-1 space-y-5">
            {catalogFiltered.length === 0 ? (
              <div className="text-center py-14 px-4 bg-white dark:bg-slate-800 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700">
                <Package size={36} className="mx-auto text-slate-300 dark:text-slate-600 mb-2" />
                <p className="text-sm font-bold text-slate-500 dark:text-slate-400">
                  No se encontraron productos para "{searchTerm}".
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchTerm('');
                    setSelectedCategory('Todos');
                  }}
                  className="mt-3 text-xs font-black text-sky-600 hover:underline uppercase tracking-wider"
                >
                  Ver todo el catálogo
                </button>
              </div>
            ) : (
              catalogFiltered.map((cat) => (
                <div key={cat.categoria} className="space-y-2.5">
                  <div className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-400 dark:text-slate-500 px-1 flex items-center justify-between border-b border-slate-200 dark:border-slate-700/80 pb-1.5">
                    <span>{cat.categoria}</span>
                    <span>{cat.productos.length} prod.</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {cat.productos.map((prod) => (
                      <div
                        key={prod.nombre}
                        className="bg-white dark:bg-slate-800 p-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-700 shadow-sm space-y-2"
                      >
                        <div className="font-black text-sm text-slate-800 dark:text-slate-100 leading-snug">
                          {prod.nombre}
                        </div>

                        <div className="space-y-1.5">
                          {prod.presentacionesFiltradas.map(({ pres, precioBase }) => {
                            const key = `${prod.nombre}|${pres}`;
                            const qty = cantidadesPorKey[key] || 0;
                            const precioVigente = isGlobalDiscountActive
                              ? roundTwo(precioBase * (1 - globalDiscountPercent / 100))
                              : roundTwo(precioBase);
                            const stockInfo = getStockInfo(key);

                            return (
                              <div
                                key={pres}
                                onClick={() => actualizarCantidad(prod.nombre, pres, 1)}
                                role="button"
                                tabIndex={0}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    actualizarCantidad(prod.nombre, pres, 1);
                                  }
                                }}
                                className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border transition-all cursor-pointer select-none ${
                                  qty > 0
                                    ? 'bg-sky-50 dark:bg-sky-900/25 border-sky-400 dark:border-sky-600 shadow-sm'
                                    : 'bg-slate-50 dark:bg-slate-900/50 border-slate-200/70 dark:border-slate-700/80 hover:border-sky-300 dark:hover:border-sky-700 hover:bg-sky-50/40 dark:hover:bg-slate-800'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-xs font-extrabold text-slate-700 dark:text-slate-200 truncate">
                                      {pres}
                                    </span>
                                    <span className="text-xs font-black text-emerald-600 dark:text-emerald-400">
                                      ${formatUsd(precioVigente)}
                                    </span>
                                    {isGlobalDiscountActive && precioBase > precioVigente && (
                                      <span className="text-[10px] font-bold text-slate-400 line-through">
                                        ${formatUsd(precioBase)}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[10px] font-bold text-slate-400 dark:text-slate-500 mt-0.5">
                                    {stockInfo.esDual ? (
                                      <>
                                        <span
                                          className={
                                            stockInfo.envios <= 0 ? 'text-red-400' : 'text-sky-500'
                                          }
                                        >
                                          Env: {stockInfo.envios}
                                        </span>
                                        <span className="mx-1">·</span>
                                        <span
                                          className={
                                            stockInfo.recepcion <= 0
                                              ? 'text-red-400'
                                              : 'text-emerald-500'
                                          }
                                        >
                                          Tda: {stockInfo.recepcion}
                                        </span>
                                      </>
                                    ) : (
                                      <span
                                        className={
                                          stockInfo.total <= 0 ? 'text-red-400' : 'text-sky-500'
                                        }
                                      >
                                        Stock: {stockInfo.total}
                                      </span>
                                    )}
                                  </div>
                                </div>

                                {qty > 0 ? (
                                  <div
                                    className="flex items-center gap-1 bg-white dark:bg-slate-800 border border-sky-300 dark:border-sky-700 rounded-xl p-1 shrink-0 shadow-inner"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => actualizarCantidad(prod.nombre, pres, -1)}
                                      className="w-6 h-6 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 hover:text-red-500 transition-colors"
                                      aria-label="Restar unidad"
                                    >
                                      <Minus size={13} />
                                    </button>
                                    <span className="w-6 text-center text-xs font-black text-sky-700 dark:text-sky-300">
                                      {qty}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => actualizarCantidad(prod.nombre, pres, 1)}
                                      className="w-6 h-6 rounded-lg flex items-center justify-center text-sky-600 dark:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-900/40 transition-colors"
                                      aria-label="Sumar unidad"
                                    >
                                      <Plus size={13} />
                                    </button>
                                  </div>
                                ) : (
                                  <span className="w-7 h-7 rounded-xl bg-sky-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                                    <Plus size={15} />
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* COLUMNA DERECHA: Cliente, Resumen y Vista Previa para WhatsApp */}
        <div className="xl:col-span-5 xl:sticky xl:top-6 space-y-5">
          {/* Card 0: Buscador / Vinculación Rápida de Cliente */}
          <div className="bg-white dark:bg-slate-800 p-4 md:p-5 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-sm space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-black text-xs uppercase tracking-wider text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                <UserSearch size={15} className="text-indigo-600 dark:text-indigo-400" />
                Cliente (Precarga para Venta)
              </h3>
              {clienteSeleccionado && (
                <button
                  type="button"
                  onClick={() => setClienteSeleccionado(null)}
                  className="text-[11px] font-bold text-red-500 hover:text-red-600 inline-flex items-center gap-1"
                >
                  <X size={12} /> Quitar
                </button>
              )}
            </div>

            {clienteSeleccionado ? (
              <div className="bg-indigo-50/80 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800/70 p-3.5 rounded-2xl space-y-1.5 animate-in fade-in">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-black text-sm text-indigo-950 dark:text-indigo-200 flex items-center gap-1.5">
                    <UserCheck size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                    {clienteSeleccionado.nombre}
                  </div>
                  <span className="text-[9px] font-black uppercase tracking-wider bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 px-2 py-0.5 rounded-full shrink-0">
                    Listo para pedido
                  </span>
                </div>
                <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 flex flex-wrap gap-x-3 gap-y-0.5">
                  {clienteSeleccionado.cedula && <span>C.I: {clienteSeleccionado.cedula}</span>}
                  {clienteSeleccionado.telefono && <span>Tlf: {clienteSeleccionado.telefono}</span>}
                  {clienteSeleccionado.courier && <span className="text-sky-700 dark:text-sky-400">{clienteSeleccionado.courier}</span>}
                </div>
                {clienteSeleccionado.direccion && (
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-start gap-1 pt-0.5">
                    <MapPin size={12} className="shrink-0 mt-0.5 text-indigo-500" />
                    <span className="line-clamp-2 leading-snug">{clienteSeleccionado.direccion}</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex gap-2 relative">
                  <div className="relative flex-1">
                    <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                    <input
                      type="text"
                      value={busquedaCliente}
                      onChange={(e) => {
                        setBusquedaCliente(e.target.value);
                        setMostrarDropdownCliente(true);
                        setAvisoClienteFb('');
                      }}
                      onFocus={() => setMostrarDropdownCliente(true)}
                      onBlur={() => setTimeout(() => setMostrarDropdownCliente(false), 200)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && busquedaCliente.trim().length >= 2 && db && appId) {
                          e.preventDefault();
                          buscarClienteEnFirebaseCot(false);
                        }
                      }}
                      placeholder="Buscar cliente por nombre, cédula o tlf..."
                      className="w-full pl-9 pr-8 py-2.5 rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold text-slate-800 dark:text-slate-100 outline-none focus:border-indigo-500 transition-colors"
                    />
                    {busquedaCliente && (
                      <button
                        type="button"
                        onClick={() => { setBusquedaCliente(''); setAvisoClienteFb(''); }}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                      >
                        <X size={14} />
                      </button>
                    )}

                    {mostrarDropdownCliente && busquedaCliente.trim().length >= 2 && (
                      <div className="absolute z-20 top-full left-0 right-0 mt-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xl max-h-56 overflow-y-auto">
                        {sugerenciasClientes.length > 0 ? (
                          sugerenciasClientes.map((c) => (
                            <button
                              key={c.keyOriginal}
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => seleccionarClienteCRM(c)}
                              className="w-full text-left p-3 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 border-b border-slate-100 dark:border-slate-700 last:border-0 transition-colors"
                            >
                              <div className="font-bold text-xs text-slate-800 dark:text-slate-100">{c.nombre}</div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                {c.cedula} · {c.telefono}
                              </div>
                              {c.direccion && c.direccion !== 'No especificada' && (
                                <div className="text-[10px] text-indigo-600 dark:text-indigo-400 truncate mt-0.5">
                                  {c.direccion}
                                </div>
                              )}
                            </button>
                          ))
                        ) : (
                          <div className="p-3 text-center text-[11px] font-bold text-slate-400">
                            No aparece en los últimos 90 días. Pulsa &ldquo;Firebase&rdquo; para buscar en el historial.
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {db && appId && (
                    <button
                      type="button"
                      onClick={() => buscarClienteEnFirebaseCot(false)}
                      disabled={buscandoClienteFb || busquedaCliente.trim().length < 2}
                      title="Buscar este cliente en el historial antiguo de Firebase"
                      className="px-3 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white font-black text-[11px] uppercase tracking-wider flex items-center gap-1.5 transition-colors shrink-0"
                    >
                      {buscandoClienteFb ? <Loader2 size={14} className="animate-spin" /> : <Database size={14} />}
                      Firebase
                    </button>
                  )}
                </div>

                {avisoClienteFb && (
                  <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-900/20 px-3 py-2 rounded-xl border border-indigo-200 dark:border-indigo-800">
                    <span>{avisoClienteFb}</span>
                    {avisoClienteFb.includes('búsqueda amplia') && !buscandoClienteFb && (
                      <button
                        type="button"
                        onClick={() => buscarClienteEnFirebaseCot(true)}
                        className="text-[10px] font-black uppercase bg-indigo-600 text-white px-2 py-1 rounded-lg shrink-0"
                      >
                        Ampliar
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Card 1: Productos Seleccionados */}
          <div className="bg-white dark:bg-slate-800 p-5 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-sm space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-700 pb-3">
              <div className="flex items-center gap-2">
                <h3 className="font-black text-sm uppercase tracking-wider text-slate-800 dark:text-slate-100">
                  Productos en Cotización
                </h3>
                {totalUnidades > 0 && (
                  <span className="bg-sky-100 dark:bg-sky-900/50 text-sky-700 dark:text-sky-300 text-[10px] font-black px-2 py-0.5 rounded-full">
                    {totalUnidades} {totalUnidades === 1 ? 'ud.' : 'uds.'}
                  </span>
                )}
              </div>

              {itemsSeleccionados.length > 0 && (
                <button
                  type="button"
                  onClick={limpiarCotizacion}
                  className="text-xs font-bold text-red-500 hover:text-red-600 inline-flex items-center gap-1 transition-colors"
                >
                  <Trash2 size={13} /> Limpiar
                </button>
              )}
            </div>

            {itemsSeleccionados.length === 0 ? (
              <div className="py-10 px-4 text-center border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-2xl">
                <Calculator size={32} className="mx-auto text-slate-300 dark:text-slate-600 mb-2" />
                <p className="text-sm font-bold text-slate-500 dark:text-slate-400">
                  Tu cotización está vacía
                </p>
                <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">
                  Haz clic en cualquier producto del catálogo a la izquierda para agregarlo al instante.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[280px] overflow-y-auto pr-1">
                {itemsParaCalculo.map((item) => {
                  const subtotal = roundTwo((item.cantidad || 0) * item.precioUnitario);
                  const esPrecioEditado = item.precioCustom !== null && item.precioCustom !== '';

                  return (
                    <div
                      key={item.key}
                      className="bg-slate-50 dark:bg-slate-900/60 p-3 rounded-2xl border border-slate-200/80 dark:border-slate-700 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-extrabold text-slate-800 dark:text-slate-100 leading-tight">
                            {item.nombre}{' '}
                            <span className="text-sky-600 dark:text-sky-400">
                              {item.presentacion}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-sm font-black text-slate-900 dark:text-white">
                            ${formatUsd(subtotal)}
                          </span>
                          <button
                            type="button"
                            onClick={() => eliminarItem(item.key)}
                            className="text-slate-400 hover:text-red-500 transition-colors p-0.5"
                            aria-label="Quitar producto"
                          >
                            <X size={16} />
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        {/* Stepper cantidad */}
                        <div className="flex items-center gap-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-1">
                          <button
                            type="button"
                            onClick={() =>
                              actualizarCantidad(item.nombre, item.presentacion, -1)
                            }
                            className="w-6 h-6 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 hover:text-red-500"
                          >
                            <Minus size={12} />
                          </button>
                          <input
                            type="number"
                            min="1"
                            value={item.cantidad === 0 ? '' : item.cantidad}
                            onChange={(e) => cambiarCantidadDirecta(item.key, e.target.value)}
                            onBlur={() => limpiarCantidadCero(item.key)}
                            className="w-10 text-center text-xs font-black bg-transparent outline-none text-slate-800 dark:text-white"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              actualizarCantidad(item.nombre, item.presentacion, 1)
                            }
                            className="w-6 h-6 rounded-lg flex items-center justify-center text-sky-600 dark:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-900/40"
                          >
                            <Plus size={12} />
                          </button>
                        </div>

                        {/* Precio unitario editable */}
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] font-black uppercase text-slate-400">
                            Precio c/u:
                          </span>
                          <div className="relative flex items-center">
                            <span className="absolute left-2 text-xs font-black text-slate-400">
                              $
                            </span>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              placeholder={String(item.precioCatalogo)}
                              value={esPrecioEditado ? item.precioCustom : ''}
                              onChange={(e) => cambiarPrecioCustom(item.key, e.target.value)}
                              className={`w-20 pl-5 pr-2 py-1 rounded-lg border text-xs font-black outline-none transition-colors ${
                                esPrecioEditado
                                  ? 'border-amber-400 bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-300'
                                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 focus:border-sky-500'
                              }`}
                            />
                          </div>
                          {esPrecioEditado && (
                            <button
                              type="button"
                              onClick={() => cambiarPrecioCustom(item.key, '')}
                              title="Restaurar precio de catálogo"
                              className="text-amber-600 hover:text-amber-700 p-1"
                            >
                              <RotateCcw size={13} />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Selector Rápido de Delivery / Envío Pago Nacional */}
            <div className="border-t border-slate-100 dark:border-slate-700 pt-3 space-y-2.5">
              <div className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 ml-1">
                Agregar Delivery o Envío Pago (Opcional)
              </div>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setTipoEnvio('ninguno');
                    setZonaDelivery(null);
                  }}
                  className={`py-2 px-2.5 rounded-xl text-[11px] font-black uppercase tracking-wide border transition-all ${
                    tipoEnvio === 'ninguno'
                      ? 'bg-slate-800 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-800 dark:border-slate-100 shadow-sm'
                      : 'bg-slate-50 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:border-slate-300'
                  }`}
                >
                  Sin envío
                </button>
                <button
                  type="button"
                  onClick={() => setTipoEnvio('delivery')}
                  className={`py-2 px-2.5 rounded-xl text-[11px] font-black uppercase tracking-wide border transition-all flex items-center justify-center gap-1.5 ${
                    tipoEnvio === 'delivery'
                      ? 'bg-fuchsia-600 text-white border-fuchsia-600 shadow-sm'
                      : 'bg-slate-50 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:border-fuchsia-300'
                  }`}
                >
                  <Bike size={14} /> Delivery
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTipoEnvio('nacional');
                    setZonaDelivery(null);
                  }}
                  className={`py-2 px-2.5 rounded-xl text-[11px] font-black uppercase tracking-wide border transition-all flex items-center justify-center gap-1.5 ${
                    tipoEnvio === 'nacional'
                      ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
                      : 'bg-slate-50 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:border-sky-300'
                  }`}
                >
                  <Truck size={14} /> Envío Pago
                </button>
              </div>

              {tipoEnvio === 'delivery' && (
                <div className="bg-fuchsia-50/70 dark:bg-fuchsia-950/25 p-3 rounded-2xl border border-fuchsia-200 dark:border-fuchsia-800/60 animate-in fade-in">
                  <SelectorZonaDelivery
                    zonas={zonasDelivery}
                    zonaSeleccionada={zonaDelivery}
                    costoEnvio={costoEnvio}
                    onSeleccionarZona={(z) => {
                      setZonaDelivery(z);
                      setCostoEnvio(String(z.precio));
                    }}
                    onLimpiarZona={() => setZonaDelivery(null)}
                    onCambiarCostoManual={(val) => {
                      setZonaDelivery(null);
                      setCostoEnvio(val);
                    }}
                    esAdmin={esAdmin}
                    perfil={perfil}
                    db={db}
                    appId={appId}
                    loggear={loggear}
                    dialogs={dialogs}
                    compacto
                  />
                </div>
              )}

              {tipoEnvio === 'nacional' && (
                <div className="bg-sky-50/70 dark:bg-sky-950/25 p-3 rounded-2xl border border-sky-200 dark:border-sky-800/60 space-y-2.5 animate-in fade-in">
                  <div>
                    <label className="text-[10px] font-black uppercase text-sky-700 dark:text-sky-300 block mb-1.5 ml-1">
                      Agencia de Envío Nacional
                    </label>
                    <div className="grid grid-cols-4 gap-1.5">
                      {AGENCIAS_ENVIO.map((agencia) => (
                        <button
                          key={agencia}
                          type="button"
                          onClick={() => setAgenciaEnvio(agencia)}
                          className={`py-1.5 px-2 rounded-lg text-xs font-black border transition-all ${
                            agenciaEnvio === agencia
                              ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
                              : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-sky-200 dark:border-slate-700 hover:border-sky-400'
                          }`}
                        >
                          {agencia}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="text-[10px] font-black uppercase text-sky-700 dark:text-sky-300 block mb-1 ml-1">
                      Monto Envío Pago ($)
                    </label>
                    <div className="relative flex items-center">
                      <span className="absolute left-3 text-xs font-black text-sky-500">$</span>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="Ej: 3"
                        value={costoEnvio}
                        onChange={(e) => setCostoEnvio(e.target.value)}
                        className="w-full pl-7 pr-3 py-2 rounded-xl border border-sky-200 dark:border-sky-800 bg-white dark:bg-slate-800 text-sm font-black outline-none focus:border-sky-500 dark:text-white"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Ajustes Opcionales (Descuento, Mensaje de validez) */}
            <div className="border-t border-slate-100 dark:border-slate-700 pt-3">
              <button
                type="button"
                onClick={() => setMostrarOpciones((prev) => !prev)}
                className="w-full flex items-center justify-between text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
              >
                <span className="flex items-center gap-1.5">
                  <SlidersHorizontal size={14} />
                  Ajustes opcionales (Descuento, Nota)
                </span>
                <span className="text-[10px] font-bold">
                  {tieneOpcionesActivas ? '● Activos' : mostrarOpciones ? 'Ocultar' : 'Mostrar'}
                </span>
              </button>

              {mostrarOpciones && (
                <div className="mt-3 space-y-3 bg-slate-50 dark:bg-slate-900/50 p-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-700 animate-in fade-in">
                  <div>
                    <label className="text-[10px] font-black uppercase text-slate-500 dark:text-slate-400 block mb-1 ml-1">
                      Descuento (%)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="100"
                      placeholder="0"
                      value={descuentoExtra}
                      onChange={(e) => setDescuentoExtra(e.target.value)}
                      className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold outline-none focus:border-sky-500 dark:text-white"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[10px] font-black uppercase text-slate-500 dark:text-slate-400 ml-1 flex items-center gap-1">
                        <Clock size={11} /> Mensaje de Validez
                      </label>
                      {mensajeValidez !== DEFAULT_MENSAJE_VALIDEZ && (
                        <button
                          type="button"
                          onClick={() => setMensajeValidez(DEFAULT_MENSAJE_VALIDEZ)}
                          className="text-[10px] font-bold text-sky-600 hover:underline"
                        >
                          Restaurar 24h
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      value={mensajeValidez}
                      onChange={(e) => setMensajeValidez(e.target.value)}
                      className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold outline-none focus:border-sky-500 dark:text-white"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Totales Destacados */}
            {resumen.lineas.length > 0 && (
              <div className="bg-[#003366] dark:bg-slate-950 text-white p-4 rounded-2xl shadow-inner space-y-1.5">
                <div className="flex items-baseline justify-between">
                  <span className="text-[11px] font-black uppercase tracking-widest text-sky-200/80">
                    Total USD
                  </span>
                  <span className="text-2xl font-black">${formatUsd(resumen.totalUsd)}</span>
                </div>
                {resumen.tasa > 0 && (
                  <div className="flex items-baseline justify-between border-t border-white/15 pt-2">
                    <span className="text-xs font-bold text-sky-200">
                      {formatUsd(resumen.totalUsd)} x {formatBs(resumen.tasa)}
                    </span>
                    <span className="text-lg font-black text-emerald-300">
                      {formatBs(resumen.totalBs)} Bs
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Card 2: Vista Previa WhatsApp y Botones de Acción */}
          {resumen.lineas.length > 0 && (
            <div className="bg-white dark:bg-slate-800 p-5 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-sm space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <MessageCircle size={15} className="text-[#25D366]" />
                  Vista Previa WhatsApp
                </span>
                <div className="flex bg-slate-100 dark:bg-slate-900 p-1 rounded-xl border border-slate-200 dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => setVistaPreviaModo('whatsapp')}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider flex items-center gap-1 transition-colors ${
                      vistaPreviaModo === 'whatsapp'
                        ? 'bg-white dark:bg-slate-700 text-emerald-600 dark:text-emerald-400 shadow-sm'
                        : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
                    }`}
                  >
                    <Eye size={11} /> Visual
                  </button>
                  <button
                    type="button"
                    onClick={() => setVistaPreviaModo('texto')}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider flex items-center gap-1 transition-colors ${
                      vistaPreviaModo === 'texto'
                        ? 'bg-white dark:bg-slate-700 text-sky-600 dark:text-sky-400 shadow-sm'
                        : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
                    }`}
                  >
                    <FileText size={11} /> Texto
                  </button>
                </div>
              </div>

              {vistaPreviaModo === 'whatsapp' ? (
                <div className="bg-[#e5ddd5] dark:bg-slate-900/90 p-4 rounded-2xl border border-slate-200 dark:border-slate-700">
                  <div className="bg-[#dcf8c6] dark:bg-[#005c4b] text-slate-900 dark:text-slate-100 p-3.5 rounded-2xl rounded-tr-sm shadow-sm text-sm font-medium ml-auto max-w-full">
                    {textoCotizacion.split('\n').map((line, idx) => renderWhatsAppLine(line, idx))}
                    <div className="text-[10px] text-slate-500 dark:text-emerald-200/70 text-right mt-1.5 font-semibold">
                      {horaActual} ✓✓
                    </div>
                  </div>
                </div>
              ) : (
                <pre className="bg-slate-900 text-slate-100 p-4 rounded-2xl text-xs font-mono whitespace-pre-wrap break-words overflow-x-auto border border-slate-700 leading-relaxed select-all">
                  {textoCotizacion}
                </pre>
              )}

              {/* Botón Principal: Copiar para WhatsApp */}
              <button
                type="button"
                onClick={copiarCotizacion}
                className={`w-full py-4 px-5 rounded-2xl font-black text-sm uppercase tracking-wider shadow-lg transition-all flex items-center justify-center gap-2 ${
                  copiado
                    ? 'bg-emerald-600 text-white scale-[1.01]'
                    : 'bg-[#25D366] hover:bg-[#1ebe5d] text-white hover:shadow-xl active:scale-[0.99]'
                }`}
              >
                {copiado ? (
                  <>
                    <Check size={20} /> ¡Copiado! Listo para pegar en WhatsApp
                  </>
                ) : (
                  <>
                    <Copy size={18} /> Copiar Cotización para WhatsApp
                  </>
                )}
              </button>

              {/* Acciones Secundarias */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={abrirWhatsApp}
                  className="py-2.5 px-4 rounded-xl bg-emerald-50 dark:bg-emerald-900/25 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 font-black text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors"
                >
                  <MessageCircle size={15} /> Abrir WhatsApp
                </button>

                {onPasarAVenta && (
                  <button
                    type="button"
                    onClick={handlePasarAVenta}
                    className="py-2.5 px-4 rounded-xl bg-sky-50 dark:bg-sky-900/25 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 hover:bg-sky-100 dark:hover:bg-sky-900/40 font-black text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <ShoppingCart size={15} /> Pasar a Venta
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
