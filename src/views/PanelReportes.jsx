import React, { useState, useEffect, useMemo, useRef } from 'react';
import { DollarSign, Archive, Sparkles, CalendarDays, Gift, Store, Percent, TrendingUp, FileOutput, Users, Truck, Wallet, ArrowDownCircle, ShoppingBag, Briefcase, Activity, AlertCircle, History, Loader2, CheckCircle, X } from 'lucide-react';
import { ROLES, BRAND_LOGO } from '../config/constants';
import { collection, onSnapshot, getDocs, query, where, orderBy, limit, startAfter } from 'firebase/firestore';
import { db, appId } from '../config/firebase';
import {
  MESES_ES,
  getFechaCaracas,
  filtrarPedidosPorMes,
  calcularIngresosConsignacionesPorMes,
  getRangoTimestampsMes,
  calcularMetricasReporte,
  calcularVentasPorAsesora,
  generarHtmlReportePdf
} from '../utils/reportePdf';
import { analizarPagoPedido } from '../utils/pagos';

export default function PanelReportes({ pedidos, catalogo, stock, perfil }) {
  const [rangoRango, setRangoRango] = useState('hoy');
  const [asesoraFiltro, setAsesoraFiltro] = useState('todas');
  const [abonosCaja, setAbonosCaja] = useState([]);

  // Estado para descarga de PDF histórico por mes (bajo demanda)
  const [mostrarArchivoMensual, setMostrarArchivoMensual] = useState(false);
  const defaultMesAnterior = useMemo(() => {
    const hoy = getFechaCaracas();
    const dPrev = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1);
    return { mes: dPrev.getMonth(), anio: dPrev.getFullYear() };
  }, []);
  const [mesArchivo, setMesArchivo] = useState(defaultMesAnterior.mes);
  const [anioArchivo, setAnioArchivo] = useState(defaultMesAnterior.anio);
  const [descargandoMes, setDescargandoMes] = useState(false);
  const [estadoArchivo, setEstadoArchivo] = useState(null); // { tipo: 'ok' | 'vacio' | 'error', texto: string }
  const cacheMesesRef = useRef(new Map());
  const [cacheVersion, setCacheVersion] = useState(0);
  
  const getLocalToday = () => {
    const d = new Date(new Date().toLocaleString("en-US", {timeZone: "America/Caracas"}));
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  };
  
  const [fechaInicio, setFechaInicio] = useState(getLocalToday());
  const [fechaFin, setFechaFin] = useState(getLocalToday());

  const rol = perfil?.role;
  const verTotalInventario = rol === ROLES.ADMIN;
  const verDinero = true; 

  // --- LECTURA DE INGRESOS DE CAJA (CONSIGNACIONES) ACOTADA ---
  useEffect(() => {
    const ref = query(
      collection(db, 'artifacts', appId, 'public', 'data', 'ingresos_caja'),
      orderBy('fecha', 'desc'),
      limit(250)
    );
    const unsub = onSnapshot(ref, (snap) => {
        setAbonosCaja(snap.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    }, (e) => console.warn("Error cargando abonos:", e));
    return () => unsub();
  }, []);

  const abonosFiltrados = useMemo(() => {
    const d = new Date(new Date().toLocaleString("en-US", {timeZone: "America/Caracas"}));
    
    return abonosCaja.filter(a => {
      let aTime = 0;
      if (a.fecha) {
         if (a.fecha.seconds) aTime = a.fecha.seconds * 1000;
         else if (typeof a.fecha === 'number') aTime = a.fecha;
         else aTime = new Date(a.fecha).getTime();
      }
      
      if (!aTime) return false;
      const aDate = new Date(aTime);
      
      if (rangoRango === 'hoy') {
         return aDate.getDate() === d.getDate() && aDate.getMonth() === d.getMonth() && aDate.getFullYear() === d.getFullYear();
      }
      if (rangoRango === 'mes') {
         return aDate.getMonth() === d.getMonth() && aDate.getFullYear() === d.getFullYear();
      }
      if (rangoRango === 'año') {
         return aDate.getFullYear() === d.getFullYear();
      }
      if (rangoRango === 'todo') return true;
      if (rangoRango === 'custom') {
        const start = fechaInicio ? new Date(fechaInicio + 'T00:00:00').getTime() : 0;
        const end = fechaFin ? new Date(fechaFin + 'T23:59:59').getTime() : Infinity;
        return aTime >= start && aTime <= end;
      }
      return true;
    });
  }, [abonosCaja, rangoRango, fechaInicio, fechaFin]);

  const totalIngresosConsignacionesUsd = useMemo(() => {
    return abonosFiltrados
      .filter(a => a.concepto && a.concepto.includes('Consignación'))
      .reduce((acc, curr) => acc + (parseFloat(curr.monto) || 0), 0);
  }, [abonosFiltrados]);

  const validados = useMemo(() => {
    return pedidos.filter(p => 
      p.status !== 'Pendiente' && 
      p.status !== 'Rechazado' && 
      p.status !== 'Anulado' && 
      !p.esPublico
    );
  }, [pedidos]);

  // --- CÁLCULO DINÁMICO DE CUENTAS POR COBRAR Y ABONOS ---
  const consignacionesPendientes = useMemo(() => {
    // 1. Extraemos todas las consignaciones (Calculando el valor real si son antiguas)
    const consignaciones = validados.filter(p => p.esConsignacion).map(c => {
       let totalOriginal = parseFloat(c.totalOrdenOriginalUsd);
       
       // SALVAGUARDA: Si es una consignación antigua sin total guardado, lo calculamos al vuelo.
       if (isNaN(totalOriginal) || totalOriginal <= 0) {
          let subVentasCalculadas = 0;
          if (c.carritoObj) {
            Object.entries(c.carritoObj).forEach(([key, qty]) => {
              if (c.preciosPersonalizados?.[key]) {
                subVentasCalculadas += (parseFloat(c.preciosPersonalizados[key]) * qty);
              } else {
                const [n, pr] = key.split('|');
                catalogo.forEach(cat => cat.productos.forEach(prod => { 
                  if(prod.nombre===n){ 
                    const i=prod.presentaciones.indexOf(pr); 
                    if (i >= 0 && prod.precios) subVentasCalculadas += (prod.precios[i]*qty); 
                  }
                }));
              }
            });
          }
          const descGlobal = c.descuentoGlobalAplicado || 0;
          const descAsesor = c.descuentoPorcentaje || 0;
          const totalProd = (subVentasCalculadas * (1 - descGlobal / 100)) * (1 - descAsesor / 100);
          const costoEnvio = parseFloat(c.costoEnvio) || 0;
          const creditoR = parseFloat(c.montoCreditoRegaloUsd) || 0;
          totalOriginal = totalProd + costoEnvio - creditoR;
       }

       if (isNaN(totalOriginal) || totalOriginal < 0) totalOriginal = 0;
       const pagoInicial = analizarPagoPedido(c).basePagadaUsd;

       return {
          ...c,
          deudaRestante: totalOriginal - pagoInicial,
          totalFacturadoBase: totalOriginal
       };
    });

    // 2. Extraemos todos los abonos globales validados de todo el historial
    const abonos = validados.filter(p => p.esAbono);

    // 3. Agrupamos el saldo abonado por cada cliente
    const pagosPorCliente = {};
    abonos.forEach(a => {
       const key = (a.clienteNombre || '').toLowerCase().trim();
       pagosPorCliente[key] = (pagosPorCliente[key] || 0) + analizarPagoPedido(a).basePagadaUsd;
    });

    // 4. Aplicamos los abonos a las consignaciones (desde la más vieja a la más nueva)
    consignaciones.sort((a,b) => a.fechaCreacion - b.fechaCreacion);
    
    consignaciones.forEach(c => {
       const key = (c.clienteNombre || '').toLowerCase().trim();
       let pagoDisp = pagosPorCliente[key] || 0;
       
       if (pagoDisp > 0 && c.deudaRestante > 0) {
           if (pagoDisp >= c.deudaRestante) {
               pagosPorCliente[key] = pagoDisp - c.deudaRestante;
               c.deudaRestante = 0;
           } else {
               c.deudaRestante -= pagoDisp;
               pagosPorCliente[key] = 0;
           }
       }
    });

    // 5. Retornamos solo aquellas que aún conservan deuda pendiente
    return consignaciones
      .filter(c => c.deudaRestante > 0.01) // Margen de error de decimales
      .map(c => ({
          ...c,
          saldoPendiente: c.deudaRestante,
          totalOrdenOriginalUsd: c.totalFacturadoBase
      }))
      .sort((a,b) => b.deudaRestante - a.deudaRestante);
  }, [validados, catalogo]);

  const totalDeudaConsignaciones = useMemo(() => {
    return consignacionesPendientes.reduce((acc, curr) => acc + (parseFloat(curr.saldoPendiente) || 0), 0);
  }, [consignacionesPendientes]);

  const parseDateVzla = (dateStr) => {
     if (!dateStr || dateStr === 'Sin Fecha') return 0;
     const parts = dateStr.split('/');
     return parts.length === 3 ? new Date(parts[2], parts[1] - 1, parts[0]).getTime() : 0;
  };

  const pedidosFiltrados = useMemo(() => {
    const d = new Date(new Date().toLocaleString("en-US", {timeZone: "America/Caracas"}));
    
    return validados.filter(p => {
      // Para pedidos normales usamos su fecha pautada de despacho. 
      // Para los Abonos usamos el momento exacto en que Administración validó el dinero.
      let fechaCmp = p.fechaDespacho;
      
      if (p.esAbono) {
         if (p.fechaValidacion) {
            fechaCmp = p.fechaValidacion; 
         } else {
            const pTime = new Date(p.fechaCreacion);
            fechaCmp = `${String(pTime.getDate()).padStart(2,'0')}/${String(pTime.getMonth()+1).padStart(2,'0')}/${pTime.getFullYear()}`;
         }
      }

      if (rangoRango === 'hoy') {
         const todayStr = `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()}`;
         return fechaCmp === todayStr;
      }
      if (rangoRango === 'mes') {
         const [, dMes, dAno] = (fechaCmp || '').split('/');
         return dMes === String(d.getMonth()+1).padStart(2,'0') && dAno === String(d.getFullYear());
      }
      if (rangoRango === 'año') {
         const [, , dAno] = (fechaCmp || '').split('/');
         return dAno === String(d.getFullYear());
      }
      if (rangoRango === 'todo') return true;
      if (rangoRango === 'custom') {
        const pTime = parseDateVzla(fechaCmp);
        const start = fechaInicio ? new Date(fechaInicio + 'T00:00:00').getTime() : 0;
        const end = fechaFin ? new Date(fechaFin + 'T23:59:59').getTime() : Infinity;
        return pTime >= start && pTime <= end;
      }
      return true;
    });
  }, [validados, rangoRango, fechaInicio, fechaFin]);

  const diasSeleccionados = useMemo(() => {
    const d = new Date(new Date().toLocaleString("en-US", {timeZone: "America/Caracas"}));
    if (rangoRango === 'hoy') return 1;
    if (rangoRango === 'mes') return d.getDate();
    if (rangoRango === 'año') {
      const start = new Date(d.getFullYear(), 0, 1);
      return Math.max(1, Math.ceil((d.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)));
    }
    if (rangoRango === 'custom') {
      if (!fechaInicio || !fechaFin) return 1;
      const start = new Date(fechaInicio + 'T00:00:00').getTime();
      const end = new Date(fechaFin + 'T23:59:59').getTime();
      return Math.max(1, Math.ceil((end - start) / (1000 * 60 * 60 * 24)) + 1);
    }
    if (rangoRango === 'todo') {
      let minTime = d.getTime();
      validados.forEach(p => {
        const pt = parseDateVzla(p.fechaDespacho);
        if (pt > 0 && pt < minTime) minTime = pt;
      });
      return Math.max(1, Math.ceil((d.getTime() - minTime) / (1000 * 60 * 60 * 24)) + 1);
    }
    return 1;
  }, [rangoRango, fechaInicio, fechaFin, validados]);

  const metricas = useMemo(
    () => calcularMetricasReporte(pedidosFiltrados, catalogo),
    [pedidosFiltrados, catalogo]
  );

  const ventasPorAsesora = useMemo(
    () => calcularVentasPorAsesora(pedidosFiltrados),
    [pedidosFiltrados]
  );

  const listadoAsesorasUnicas = useMemo(() => {
    const names = pedidosFiltrados.map(p => p.asesora || 'Sin Asignar');
    return ['todas', ...new Set(names)];
  }, [pedidosFiltrados]);

  const ventasPorAsesoraFiltradas = useMemo(() => {
    if (asesoraFiltro === 'todas') return ventasPorAsesora;
    return ventasPorAsesora.filter(as => as.nombre === asesoraFiltro);
  }, [ventasPorAsesora, asesoraFiltro]);

  const totalValInventario = useMemo(() => {
    let valorInicialStock = 0;
    Object.entries(stock).forEach(([key, val]) => {
      const cantEnvios = typeof val === 'object' ? (val.envios || 0) : (val || 0);
      const cantRecepcion = typeof val === 'object' ? (val.recepcion || 0) : 0;
      const totalCant = cantEnvios + cantRecepcion;

      if (totalCant > 0) {
        const [n, pr] = key.split('|');
        catalogo.forEach(cat => cat.productos.forEach(p => { 
          if(p.nombre === n){ 
            const i = p.presentaciones.indexOf(pr); 
            if(i >= 0) valorInicialStock += (totalCant * p.precios[i]); 
          } 
        }));
      }
    });

    let valorDescontarPorDespachos = 0;
    pedidosFiltrados.forEach(p => {
      if (p.esAbono) return; // Los abonos no descuentan mercancía
      const sumarAlDescuento = (carrito) => {
         if (!carrito) return;
         Object.entries(carrito).forEach(([key, qty]) => {
            const [n, pr] = key.split('|');
            catalogo.forEach(cat => cat.productos.forEach(prod => {
              if (prod.nombre === n) {
                const idx = prod.presentaciones.indexOf(pr);
                if (idx >= 0 && prod.precios) { 
                  valorDescontarPorDespachos += (prod.precios[idx] * qty); 
                }
              }
            }));
          });
      };
      sumarAlDescuento(p.carritoObj);
      sumarAlDescuento(p.carritoObsequiosObj);
    });

    return Math.max(0, valorInicialStock - valorDescontarPorDespachos);
  }, [stock, catalogo, pedidosFiltrados]);

  const dataProductos = useMemo(() => {
    const map = {};
    pedidosFiltrados.forEach(p => {
      if (p.esAbono) return; // Los abonos no afectan al TOP 10 de productos físicos
      const contabilizar = (carrito) => {
         if (!carrito) return;
         Object.entries(carrito).forEach(([key, qty]) => {
            if (!map[key]) map[key] = { cantidad: 0, valor: 0 };
            map[key].cantidad += qty;
            
            let precioUnitario = 0;
            if (p.preciosPersonalizados?.[key]) {
               precioUnitario = parseFloat(p.preciosPersonalizados[key]);
            } else {
               const [n, pr] = key.split('|');
               catalogo.forEach(c => c.productos.forEach(prod => {
                 if (prod.nombre === n) {
                   const idx = prod.presentaciones.indexOf(pr);
                   if (idx >= 0) precioUnitario = prod.precios[idx] || 0;
                 }
               }));
            }
            map[key].valor += (qty * precioUnitario);
          });
      };
      contabilizar(p.carritoObj);
      contabilizar(p.carritoObsequiosObj);
    });
    
    return Object.entries(map).map(([key, data]) => {
      const promedio = data.cantidad / diasSeleccionados;
      return { 
          key, 
          cantidad: data.cantidad, 
          valor: data.valor,
          promedioDiario: promedio.toFixed(2)
      };
    }).sort((a, b) => b.cantidad - a.cantidad);
  }, [pedidosFiltrados, catalogo, diasSeleccionados]);

  const topProductos = dataProductos.slice(0, 10);

  const imprimirPDFVentas = () => {
    const printWindow = window.open('', '_blank');
    if (!printWindow) return alert("Por favor permite las ventanas emergentes (Pop-ups) para generar el PDF.");

    let periodoEtiqueta = '';
    const d = getFechaCaracas();

    if (rangoRango === 'hoy') {
      periodoEtiqueta = `Hoy (${d.toLocaleDateString('es-VE')})`;
    } else if (rangoRango === 'mes') {
      periodoEtiqueta = `Mes de ${MESES_ES[d.getMonth()]} ${d.getFullYear()}`;
    } else if (rangoRango === 'año') {
      periodoEtiqueta = `Año ${d.getFullYear()}`;
    } else if (rangoRango === 'todo') {
      periodoEtiqueta = `Histórico Completo`;
    } else if (rangoRango === 'custom') {
      periodoEtiqueta = `Del ${fechaInicio.split('-').reverse().join('/')} al ${fechaFin.split('-').reverse().join('/')}`;
    }

    const html = generarHtmlReportePdf({
      periodoEtiqueta,
      pedidosFiltrados,
      metricas,
      ventasPorAsesora,
      totalIngresosConsignacionesUsd,
      consignacionesPendientes,
      catalogo,
      brandLogo: BRAND_LOGO,
      esArchivoHistorico: false
    });

    printWindow.document.write(html);
    printWindow.document.close();
    setTimeout(() => { printWindow.print(); }, 1000);
  };

  // Años disponibles para consulta histórica (desde 2024 hasta el año actual)
  const aniosDisponibles = useMemo(() => {
    const anioActual = getFechaCaracas().getFullYear();
    const anioInicio = Math.min(2024, anioActual - 2);
    const arr = [];
    for (let y = anioActual; y >= anioInicio; y--) {
      arr.push(y);
    }
    return arr;
  }, []);

  // Últimos 3 meses cerrados como accesos rápidos
  const accesosRapidosMeses = useMemo(() => {
    const hoy = getFechaCaracas();
    return [1, 2, 3].map((offset) => {
      const d = new Date(hoy.getFullYear(), hoy.getMonth() - offset, 1);
      return {
        mes: d.getMonth(),
        anio: d.getFullYear(),
        etiqueta: `${MESES_ES[d.getMonth()].slice(0, 3)} ${d.getFullYear()}`
      };
    });
  }, []);

  const consultarPedidosMesEnFirebase = async (year, monthIndex) => {
    const { tsInicio, tsFin } = getRangoTimestampsMes(year, monthIndex, 5, 3);
    const pedidosRef = collection(db, 'artifacts', appId, 'public', 'data', 'pedidos');
    const todosLeidos = [];
    let lastDoc = null;
    const BATCH_SIZE = 1000;
    const MAX_BATCHES = 5;

    for (let page = 0; page < MAX_BATCHES; page++) {
      const constraints = [
        where('fechaCreacion', '>=', tsInicio),
        where('fechaCreacion', '<=', tsFin),
        orderBy('fechaCreacion', 'asc'),
        limit(BATCH_SIZE)
      ];
      if (lastDoc) constraints.push(startAfter(lastDoc));

      const snap = await getDocs(query(pedidosRef, ...constraints));
      snap.forEach((docSnap) => {
        todosLeidos.push({ id: docSnap.id, ...docSnap.data() });
      });

      if (snap.docs.length < BATCH_SIZE) break;
      lastDoc = snap.docs[snap.docs.length - 1];
    }

    const delMes = filtrarPedidosPorMes(todosLeidos, year, monthIndex);
    delMes.sort((a, b) => (b.fechaCreacion || 0) - (a.fechaCreacion || 0));
    return delMes;
  };

  const descargarPDFMesHistorico = async (targetMes = mesArchivo, targetAnio = anioArchivo) => {
    if (descargandoMes) return;

    const nombreMes = MESES_ES[targetMes];
    const cacheKey = `${targetAnio}-${String(targetMes + 1).padStart(2, '0')}`;

    // Abrir la ventana síncronamente dentro del clic para evitar bloqueo de pop-ups
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      setEstadoArchivo({
        tipo: 'error',
        texto: 'El navegador bloqueó la ventana emergente. Permite los pop-ups para descargar el PDF.'
      });
      return;
    }

    const yaEnCache = cacheMesesRef.current.has(cacheKey);

    if (!yaEnCache) {
      printWindow.document.write(`
        <!DOCTYPE html>
        <html>
          <head><meta charset="utf-8" /><title>Generando PDF - ${nombreMes} ${targetAnio}</title></head>
          <body style="font-family: system-ui, -apple-system, sans-serif; display:flex; align-items:center; justify-content:center; min-height:100vh; margin:0; background:#f8fafc; color:#0f172a;">
            <div style="text-align:center; padding:32px; background:white; border-radius:20px; box-shadow:0 10px 25px rgba(0,0,0,0.08); max-width:380px;">
              <div style="font-size:18px; font-weight:800; margin-bottom:8px;">Consultando ${nombreMes} ${targetAnio}...</div>
              <div style="font-size:13px; color:#64748b;">Descargando únicamente los registros de este mes para generar el PDF.</div>
            </div>
          </body>
        </html>
      `);
      printWindow.document.close();
    }

    setDescargandoMes(true);
    setEstadoArchivo(null);

    try {
      let pedidosDelMes;
      if (yaEnCache) {
        pedidosDelMes = cacheMesesRef.current.get(cacheKey);
      } else {
        pedidosDelMes = await consultarPedidosMesEnFirebase(targetAnio, targetMes);
        cacheMesesRef.current.set(cacheKey, pedidosDelMes);
        setCacheVersion((v) => v + 1);
      }

      if (!pedidosDelMes || pedidosDelMes.length === 0) {
        printWindow.close();
        setEstadoArchivo({
          tipo: 'vacio',
          texto: `No se encontraron ventas validadas en ${nombreMes} ${targetAnio}.`
        });
        setDescargandoMes(false);
        return;
      }

      const metricasMes = calcularMetricasReporte(pedidosDelMes, catalogo);
      const asesorasMes = calcularVentasPorAsesora(pedidosDelMes);
      const ingresosConsigMes = calcularIngresosConsignacionesPorMes(abonosCaja, targetAnio, targetMes);

      const html = generarHtmlReportePdf({
        periodoEtiqueta: `Mes de ${nombreMes} ${targetAnio}`,
        pedidosFiltrados: pedidosDelMes,
        metricas: metricasMes,
        ventasPorAsesora: asesorasMes,
        totalIngresosConsignacionesUsd: ingresosConsigMes,
        consignacionesPendientes: [],
        catalogo,
        brandLogo: BRAND_LOGO,
        esArchivoHistorico: true
      });

      printWindow.document.open();
      printWindow.document.write(html);
      printWindow.document.close();

      setEstadoArchivo({
        tipo: 'ok',
        texto: `${nombreMes} ${targetAnio}: ${pedidosDelMes.length} órdenes · Total bruto $${metricasMes.totalBrutoGeneralUsd.toFixed(2)}${yaEnCache ? ' (desde caché, 0 lecturas extra)' : ' (guardado en caché de sesión)'}.`
      });

      setTimeout(() => {
        try {
          printWindow.focus();
          printWindow.print();
        } catch (err) {
          console.warn('No se pudo abrir el diálogo de impresión automáticamente:', err);
        }
      }, 900);
    } catch (error) {
      console.error('Error consultando mes histórico:', error);
      try { printWindow.close(); } catch {}
      setEstadoArchivo({
        tipo: 'error',
        texto: 'Ocurrió un error al consultar ese mes en Firebase. Revisa tu conexión e intenta de nuevo.'
      });
    } finally {
      setDescargandoMes(false);
    }
  };

  const cacheKeySeleccionado = `${anioArchivo}-${String(mesArchivo + 1).padStart(2, '0')}`;
  const mesSeleccionadoEnCache = useMemo(
    () => cacheMesesRef.current.has(cacheKeySeleccionado),
    [cacheKeySeleccionado, cacheVersion]
  );

  return (
    <div className="space-y-6 animate-in fade-in">
      <div className="bg-white dark:bg-[#102034] p-4 md:p-6 rounded-xl border border-[#C3C6D1]/75 dark:border-[#26364A] shadow-card flex flex-col gap-5 transition-colors">
        
        <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4">
          <div>
            <h2 className="font-display text-lg md:text-xl font-bold text-[#0B1C30] dark:text-white flex items-center gap-2"><CalendarDays size={20} className="text-[#006398] dark:text-[#93CCFF]"/> Período del Reporte</h2>
            <p className="text-xs text-[#43474F] dark:text-slate-400 mt-0.5">Las métricas se calculan según las fechas de despacho y canales validados.</p>
          </div>
          
          <div className="flex flex-col sm:flex-row gap-3 w-full xl:w-auto items-start sm:items-center">
            <div className="flex overflow-x-auto gap-1 bg-[#EFF4FF] dark:bg-[#0B1C30] p-1 rounded-lg border border-[#C3C6D1]/70 dark:border-[#26364A] w-full sm:w-max">
              {[
                { id: 'hoy', label: 'Hoy' },
                { id: 'mes', label: 'Mes Actual' },
                { id: 'año', label: 'Este Año' },
                { id: 'todo', label: 'Histórico' },
                { id: 'custom', label: 'Personalizado' }
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setRangoRango(opt.id)}
                  className={`px-3.5 py-2 text-xs font-semibold rounded-md whitespace-nowrap transition-colors ${
                    rangoRango === opt.id
                      ? 'bg-[#001E40] dark:bg-[#006398] text-white shadow-sm'
                      : 'text-[#43474F] dark:text-slate-300 hover:text-[#0B1C30] dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            
            {verDinero && (
              <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto shrink-0">
                <button
                  type="button"
                  onClick={() => setMostrarArchivoMensual((prev) => !prev)}
                  className={`font-semibold py-2 px-3.5 rounded-lg flex items-center justify-center gap-1.5 text-xs transition-colors w-full sm:w-auto shrink-0 border ${
                    mostrarArchivoMensual
                      ? 'bg-[#006398] text-white border-[#006398]'
                      : 'bg-white dark:bg-[#0B1C30] hover:bg-[#EFF4FF] dark:hover:bg-[#1B2B3F] text-[#003366] dark:text-[#93CCFF] border-[#C3C6D1] dark:border-[#26364A]'
                  }`}
                >
                  <History size={15} /> PDF Meses Anteriores
                </button>

                <button type="button" onClick={imprimirPDFVentas} className="bg-[#001E40] hover:bg-[#003366] dark:bg-[#006398] dark:hover:bg-[#0284C7] text-white font-semibold py-2 px-4 rounded-lg flex items-center justify-center gap-1.5 text-xs shadow-sm transition-colors w-full sm:w-auto shrink-0">
                  <FileOutput size={15}/> Exportar PDF
                </button>
              </div>
            )}
          </div>
        </div>

        {mostrarArchivoMensual && verDinero && (
          <div className="bg-indigo-50/70 dark:bg-indigo-950/30 p-5 md:p-6 rounded-2xl border-2 border-indigo-200 dark:border-indigo-800/70 space-y-4 animate-in slide-in-from-top-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="p-2.5 bg-indigo-100 dark:bg-indigo-900/50 text-indigo-600 dark:text-indigo-400 rounded-xl shrink-0">
                  <History size={20} />
                </div>
                <div>
                  <h3 className="font-black text-indigo-950 dark:text-indigo-200 text-base">
                    Descarga de PDF de Meses Anteriores
                  </h3>
                  <p className="text-xs font-medium text-indigo-800/80 dark:text-indigo-300/80 mt-0.5 leading-relaxed">
                    Consulta <strong>solo el mes que elijas</strong> directamente en Firebase (sin cargar todo el historial en tiempo real) para proteger tu cuota gratuita. Si vuelves a descargar el mismo mes en esta sesión, se reutiliza desde caché sin lecturas extra.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMostrarArchivoMensual(false)}
                className="p-1.5 rounded-lg text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-200 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 transition-colors"
                aria-label="Cerrar panel de meses anteriores"
              >
                <X size={18} />
              </button>
            </div>

            {/* Accesos rápidos últimos 3 meses cerrados */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-black uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                Accesos rápidos:
              </span>
              {accesosRapidosMeses.map((item) => {
                const activo = mesArchivo === item.mes && anioArchivo === item.anio;
                return (
                  <button
                    key={`${item.anio}-${item.mes}`}
                    type="button"
                    onClick={() => {
                      setMesArchivo(item.mes);
                      setAnioArchivo(item.anio);
                      setEstadoArchivo(null);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all ${
                      activo
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                        : 'bg-white dark:bg-slate-800 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800 hover:border-indigo-400'
                    }`}
                  >
                    {item.etiqueta}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-4">
                <label className="text-[10px] font-black uppercase text-indigo-700 dark:text-indigo-300 mb-1.5 ml-1 block">
                  Mes a descargar
                </label>
                <select
                  value={mesArchivo}
                  onChange={(e) => {
                    setMesArchivo(Number(e.target.value));
                    setEstadoArchivo(null);
                  }}
                  disabled={descargandoMes}
                  className="w-full p-3 text-sm font-bold rounded-xl border-2 border-indigo-200 dark:border-indigo-800 bg-white dark:bg-slate-800 text-slate-800 dark:text-white outline-none focus:border-indigo-500 transition-colors cursor-pointer"
                >
                  {MESES_ES.map((nombre, idx) => (
                    <option key={nombre} value={idx}>{nombre}</option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-3">
                <label className="text-[10px] font-black uppercase text-indigo-700 dark:text-indigo-300 mb-1.5 ml-1 block">
                  Año
                </label>
                <select
                  value={anioArchivo}
                  onChange={(e) => {
                    setAnioArchivo(Number(e.target.value));
                    setEstadoArchivo(null);
                  }}
                  disabled={descargandoMes}
                  className="w-full p-3 text-sm font-bold rounded-xl border-2 border-indigo-200 dark:border-indigo-800 bg-white dark:bg-slate-800 text-slate-800 dark:text-white outline-none focus:border-indigo-500 transition-colors cursor-pointer"
                >
                  {aniosDisponibles.map((y) => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-5">
                <button
                  type="button"
                  onClick={() => descargarPDFMesHistorico(mesArchivo, anioArchivo)}
                  disabled={descargandoMes}
                  className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-black py-3.5 px-5 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 text-xs uppercase tracking-wider"
                >
                  {descargandoMes ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      Consultando {MESES_ES[mesArchivo]} {anioArchivo}...
                    </>
                  ) : (
                    <>
                      <FileOutput size={16} />
                      Descargar PDF {MESES_ES[mesArchivo]} {anioArchivo}
                      {mesSeleccionadoEnCache && (
                        <span className="ml-1 text-[9px] bg-white/20 px-1.5 py-0.5 rounded-md">Caché</span>
                      )}
                    </>
                  )}
                </button>
              </div>
            </div>

            {estadoArchivo && (
              <div
                className={`p-3.5 rounded-xl text-xs font-bold flex items-center gap-2 border ${
                  estadoArchivo.tipo === 'ok'
                    ? 'bg-emerald-50 dark:bg-emerald-900/25 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                    : estadoArchivo.tipo === 'vacio'
                      ? 'bg-amber-50 dark:bg-amber-900/25 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                      : 'bg-red-50 dark:bg-red-900/25 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800'
                }`}
              >
                {estadoArchivo.tipo === 'ok' ? (
                  <CheckCircle size={16} className="shrink-0" />
                ) : (
                  <AlertCircle size={16} className="shrink-0" />
                )}
                <span>{estadoArchivo.texto}</span>
              </div>
            )}
          </div>
        )}

        {rangoRango === 'custom' && (
          <div className="flex flex-col sm:flex-row gap-4 items-center w-full animate-in slide-in-from-top-4 bg-slate-50 dark:bg-slate-900/50 p-5 rounded-2xl border border-slate-200 dark:border-slate-700">
             <div className="flex-1 w-full">
               <label className="text-[10px] font-black uppercase text-slate-500 mb-1.5 ml-2 block">Desde (Fecha)</label>
               <input type="date" value={fechaInicio} onChange={e=>setFechaInicio(e.target.value)} className="w-full p-3 text-sm font-bold rounded-xl border-2 border-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-white outline-none focus:border-sky-500 transition-colors" />
             </div>
             <div className="flex-1 w-full">
               <label className="text-[10px] font-black uppercase text-slate-500 mb-1.5 ml-2 block">Hasta (Fecha)</label>
               <input type="date" value={fechaFin} onChange={e=>setFechaFin(e.target.value)} className="w-full p-3 text-sm font-bold rounded-xl border-2 border-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-white outline-none focus:border-sky-500 transition-colors" />
             </div>
          </div>
        )}
      </div>

      {/* METRICAS PRINCIPALES — Dirección A con tabular-nums */}
      {verDinero && (
         <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-[#001E40] dark:bg-[#0B1C30] text-white p-5 rounded-xl border border-[#003366] dark:border-[#26364A] shadow-card flex flex-col justify-center relative overflow-hidden">
               <div className="relative z-10">
                 <div className="text-[11px] uppercase font-semibold tracking-wider text-sky-200/80 mb-1">Total General Bruto (USD)</div>
                 <div className="font-display font-mono tabular-nums text-3xl font-bold">${metricas.totalBrutoGeneralUsd.toFixed(2)}</div>
                 {(metricas.totalRecargoTdcUsd > 0 || metricas.totalSobrantesUsd > 0 || metricas.totalFaltantesUsd > 0) && (
                   <div className="text-[11px] font-mono tabular-nums font-medium mt-2.5 pt-2 border-t border-white/15 text-sky-100 flex flex-wrap gap-x-3 gap-y-0.5">
                     {metricas.totalRecargoTdcUsd > 0 && <span className="text-[#FFB77D]">TDC +15%: +${metricas.totalRecargoTdcUsd.toFixed(2)}</span>}
                     {metricas.totalSobrantesUsd > 0 && <span className="text-[#68DBA9]">Sob: +${metricas.totalSobrantesUsd.toFixed(2)}</span>}
                     {metricas.totalFaltantesUsd > 0 && <span className="text-[#FFB4AB]">Falt: -${metricas.totalFaltantesUsd.toFixed(2)}</span>}
                   </div>
                 )}
               </div>
               <DollarSign size={72} className="absolute -right-3 -bottom-3 opacity-10"/>
            </div>

            <div className="bg-white dark:bg-[#102034] p-5 rounded-xl border border-[#C3C6D1]/75 dark:border-[#26364A] border-t-2 border-t-[#904D00] dark:border-t-[#FFB77D] shadow-card flex flex-col justify-center relative overflow-hidden">
               <div className="relative z-10">
                 <div className="text-[11px] uppercase font-semibold tracking-wider text-[#904D00] dark:text-[#FFB77D] mb-1">Recaudado Envíos / Delivery</div>
                 <div className="font-display font-mono tabular-nums text-3xl font-bold text-[#0B1C30] dark:text-white">${metricas.totalCobroEnviosUsd.toFixed(2)}</div>
                 <div className="text-xs font-mono tabular-nums mt-2 pt-2 border-t border-[#C3C6D1]/50 dark:border-[#26364A] text-[#43474F] dark:text-slate-300 flex flex-wrap gap-x-3 gap-y-0.5">
                    <span>Deliverys: ${metricas.totalDeliveryCobroUsd.toFixed(2)}</span>
                    <span>Envíos Nac: ${metricas.totalEnviosNacionalesCobroUsd.toFixed(2)}</span>
                 </div>
               </div>
               <Truck size={64} className="absolute -right-2 -bottom-2 opacity-[0.06]"/>
            </div>
            
            <div className="bg-white dark:bg-[#102034] p-5 rounded-xl border border-[#C3C6D1]/75 dark:border-[#26364A] border-t-2 border-t-[#006C4A] dark:border-t-[#68DBA9] shadow-card flex flex-col justify-center relative overflow-hidden">
               <div className="relative z-10">
                 <div className="text-[11px] uppercase font-semibold tracking-wider text-[#006C4A] dark:text-[#68DBA9] mb-1">Ventas Netas (Solo Productos)</div>
                 <div className="font-display font-mono tabular-nums text-3xl font-bold text-[#0B1C30] dark:text-white">${metricas.totalNetoProductosUsd.toFixed(2)}</div>
                 <div className="text-xs mt-2 pt-2 border-t border-[#C3C6D1]/50 dark:border-[#26364A] text-[#43474F] dark:text-slate-400">
                   Solo mercancía (sin envíos, recargo TDC ni diferencias)
                 </div>
               </div>
               <TrendingUp size={64} className="absolute -right-2 -bottom-2 opacity-[0.06]"/>
            </div>
         </div>
      )}

      {/* DISTRIBUCIÓN VISUAL DE INGRESOS POR MÉTODO DE PAGO */}
      {verDinero && (() => {
        const canales = [
          { nombre: 'Zelle', monto: metricas.ventasZelle || 0, color: 'bg-[#003366] dark:bg-[#93CCFF]' },
          { nombre: 'Transferencia / Pago Móvil', monto: metricas.transfPagoMovilUsd || 0, color: 'bg-[#006398] dark:bg-[#5BB8FE]' },
          { nombre: 'Binance (USDT)', monto: metricas.ventasBinance || 0, color: 'bg-[#006C4A] dark:bg-[#68DBA9]' },
          { nombre: 'Divisas Efectivo (Neto)', monto: Math.max(0, (metricas.totalEfectivoTienda || 0) - (metricas.totalVueltosDados || 0)), color: 'bg-[#0284C7] dark:bg-[#38BDF8]' },
          { nombre: 'Punto de Venta / TDC (+15%)', monto: metricas.totalPuntosTDCUsd || 0, color: 'bg-[#732EE4] dark:bg-[#D2BBFF]' }
        ].sort((a, b) => b.monto - a.monto);
        const totalCanales = canales.reduce((acc, c) => acc + c.monto, 0);
        if (totalCanales <= 0) return null;
        return (
          <div className="bg-white dark:bg-[#102034] p-5 rounded-xl border border-[#C3C6D1]/75 dark:border-[#26364A] shadow-card">
            <div className="flex items-center justify-between gap-2 mb-4 pb-2.5 border-b border-[#C3C6D1]/50 dark:border-[#26364A]">
              <h3 className="font-display font-bold text-sm text-[#0B1C30] dark:text-white">Ingresos por Método de Pago</h3>
              <span className="font-mono tabular-nums text-xs font-semibold text-[#43474F] dark:text-slate-400">
                100% = ${totalCanales.toFixed(2)}
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-3">
              {canales.map((c) => {
                const pct = totalCanales > 0 ? (c.monto / totalCanales) * 100 : 0;
                return (
                  <div key={c.nombre} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[#0B1C30] dark:text-slate-200 truncate">{c.nombre}</span>
                      <span className="font-mono tabular-nums font-semibold text-[#0B1C30] dark:text-white shrink-0">
                        ${c.monto.toFixed(2)} <span className="text-[#43474F] dark:text-slate-400 font-normal">({pct.toFixed(1)}%)</span>
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-[#EFF4FF] dark:bg-[#0B1C30] overflow-hidden">
                      <div className={`h-full rounded-full transition-all duration-300 ${c.color}`} style={{ width: `${Math.min(100, Math.max(pct > 0 ? 2 : 0, pct))}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* TRES CAMPOS: SEGMENTACIÓN DE VENTAS */}
      {verDinero && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
           <div className="bg-white dark:bg-slate-800 p-6 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-sm flex items-center gap-4 transition-colors">
              <div className="w-14 h-14 bg-orange-100 dark:bg-orange-900/30 text-orange-600 dark:text-orange-500 rounded-2xl flex items-center justify-center shrink-0">
                <Truck size={28}/>
              </div>
              <div>
                <div className="text-xs font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">Ventas y Abonos en Envíos</div>
                <div className="font-black text-2xl text-slate-800 dark:text-slate-100">${metricas.ventasEnviosUsd.toFixed(2)}</div>
              </div>
           </div>

           <div className="bg-white dark:bg-slate-800 p-6 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-sm flex items-center gap-4 transition-colors">
              <div className="w-14 h-14 bg-sky-100 dark:bg-sky-900/30 text-sky-600 dark:text-sky-500 rounded-2xl flex items-center justify-center shrink-0">
                <ShoppingBag size={28}/>
              </div>
              <div>
                <div className="text-xs font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">Ventas y Abonos Delivery</div>
                <div className="font-black text-2xl text-slate-800 dark:text-slate-100">${metricas.ventasDeliveryUsd.toFixed(2)}</div>
              </div>
           </div>

           <div className="bg-white dark:bg-slate-800 p-6 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-sm flex items-center gap-4 transition-colors">
              <div className="w-14 h-14 bg-indigo-100 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-500 rounded-2xl flex items-center justify-center shrink-0">
                <Store size={28}/>
              </div>
              <div>
                <div className="text-xs font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">Ventas y Abonos Tienda</div>
                <div className="font-black text-2xl text-slate-800 dark:text-slate-100">${metricas.ventasTiendaUsd.toFixed(2)}</div>
              </div>
           </div>
        </div>
      )}

      {/* MÉTRICAS SECUNDARIAS E INGRESOS POR ABONOS */}
      {(verDinero || verTotalInventario) && (
        <div className="space-y-6">
          {verDinero && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
               <div className="bg-emerald-50 text-emerald-900 p-5 rounded-2xl shadow-sm border-b-4 border-emerald-300 relative overflow-hidden">
                   <div className="text-[10px] uppercase font-black tracking-widest opacity-70 mb-1">Caja Física Dólares ($)</div>
                   <div className="text-2xl font-black">${(metricas.totalEfectivoTienda - metricas.totalVueltosDados).toFixed(2)}</div>
                   <div className="text-[11px] font-bold mt-2 opacity-80">
                       Entró: ${metricas.totalEfectivoTienda.toFixed(2)} <br/> 
                       Salió (Vueltos): ${metricas.totalVueltosDados.toFixed(2)}
                   </div>
               </div>
               
               <div className="bg-teal-50 text-teal-900 p-5 rounded-2xl shadow-sm border-b-4 border-teal-300 relative overflow-hidden">
                   <div className="text-[10px] uppercase font-black tracking-widest opacity-70 mb-1">Caja Física Bolívares (Bs)</div>
                   <div className="text-2xl font-black">Bs. {metricas.totalEfectivoBs.toLocaleString('es-VE', {minimumFractionDigits: 2})}</div>
                   <div className="text-[11px] font-bold mt-2 opacity-80">
                       Todo en gaveta (Los vueltos se dan digital)
                   </div>
               </div>

               <div className="bg-indigo-50 text-indigo-900 p-5 rounded-2xl shadow-sm border-b-4 border-indigo-300 relative overflow-hidden">
                   <div className="text-[10px] uppercase font-black tracking-widest opacity-70 mb-1">Punto de Venta y TDC (Bs)</div>
                   <div className="text-2xl font-black">Bs. {(metricas.totalPuntoTiendaBs + metricas.totalTarjetaCreditoBs).toLocaleString('es-VE', {minimumFractionDigits: 2})}</div>
                   <div className="text-[11px] font-bold mt-2 opacity-80">
                       Punto normal: Bs. {metricas.totalPuntoTiendaBs.toLocaleString('es-VE', {minimumFractionDigits: 2})} <br/> 
                       Tarjeta (+15%): Bs. {metricas.totalTarjetaCreditoBs.toLocaleString('es-VE', {minimumFractionDigits: 2})}
                       {metricas.totalRecargoTdcBs > 0 && (
                         <span className="text-orange-700 block">
                           Recargo 15%: Bs. {metricas.totalRecargoTdcBs.toLocaleString('es-VE', {minimumFractionDigits: 2})} (${metricas.totalRecargoTdcUsd.toFixed(2)})
                         </span>
                       )}
                       <span className="text-indigo-700 mt-1 block">En USD: ${metricas.totalPuntosTDCUsd.toFixed(2)}</span>
                   </div>
               </div>
            </div>
          )}

          {verDinero && (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6">
              <div className="bg-purple-800 text-white p-6 rounded-[2rem] shadow-md flex flex-col justify-center border-b-4 border-purple-950 relative overflow-hidden">
                 <div className="relative z-10">
                   <div className="text-[10px] uppercase font-black tracking-widest opacity-80 text-purple-200 mb-1">Pagos ZELLE ($)</div>
                   <div className="text-2xl lg:text-3xl font-black">${metricas.ventasZelle.toFixed(2)}</div>
                 </div>
                 <DollarSign size={80} className="absolute -right-4 -bottom-4 opacity-10"/>
              </div>

              <div className="bg-amber-600 text-white p-6 rounded-[2rem] shadow-md flex flex-col justify-center border-b-4 border-amber-800 relative overflow-hidden">
                 <div className="relative z-10">
                   <div className="text-[10px] uppercase font-black tracking-widest opacity-90 text-amber-100 mb-1">Pagos BINANCE (USDT)</div>
                   <div className="text-2xl lg:text-3xl font-black">${(metricas.ventasBinance || 0).toFixed(2)}</div>
                 </div>
                 <DollarSign size={80} className="absolute -right-4 -bottom-4 opacity-10"/>
              </div>
              
              <div className="bg-blue-50 text-blue-900 p-6 rounded-[2rem] shadow-sm flex flex-col justify-center border-b-4 border-blue-300 relative overflow-hidden">
                 <div className="relative z-10">
                   <div className="text-[10px] uppercase font-black tracking-widest opacity-70 mb-1">Transferencia o Pago Móvil</div>
                   <div className="text-xl lg:text-2xl font-black">${metricas.transfPagoMovilUsd.toFixed(2)}</div>
                   <div className="text-[11px] font-bold mt-2 text-blue-700">
                       En Bs: Bs. {metricas.transfPagoMovilBs.toLocaleString('es-VE', {minimumFractionDigits: 2})}
                       {metricas.totalVueltosBs > 0 && (
                         <><br/>Neto tras vueltos: Bs. {(metricas.transfPagoMovilBs - metricas.totalVueltosBs).toLocaleString('es-VE', {minimumFractionDigits: 2})}</>
                       )}
                       <br/>(Excluye Efectivo, Punto y TDC)
                   </div>
                 </div>
                 <Wallet size={80} className="absolute -right-4 -bottom-4 opacity-10"/>
              </div>

              <div className="bg-slate-100 text-slate-800 p-6 rounded-[2rem] shadow-sm flex flex-col justify-center border-b-4 border-slate-300 relative overflow-hidden">
                 <div className="relative z-10">
                   <div className="text-[10px] uppercase font-black tracking-widest opacity-70 mb-1">Ingresos en Bs Netos</div>
                   <div className="text-xl lg:text-2xl font-black">Bs. {(metricas.ventasVESNeto ?? (metricas.ventasVES - metricas.totalVueltosBs)).toLocaleString('es-VE', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</div>
                   <div className="text-[11px] font-bold mt-2 text-slate-500">
                       Bruto ingresado: Bs. {metricas.ventasVES.toLocaleString('es-VE', {minimumFractionDigits: 2})} <br/>
                       Salió en Vueltos (Pago Móvil): Bs. {metricas.totalVueltosBs.toLocaleString('es-VE', {minimumFractionDigits: 2})}
                   </div>
                 </div>
                 <TrendingUp size={80} className="absolute -right-4 -bottom-4 opacity-5"/>
              </div>
            </div>
          )}

          {verDinero && (
            <div className="bg-amber-50/90 dark:bg-amber-950/30 p-6 rounded-[2rem] border-2 border-amber-200 dark:border-amber-800/70 shadow-sm flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
              <div>
                <div className="text-[10px] uppercase font-black tracking-widest text-amber-800 dark:text-amber-300 mb-1">
                  Desglose de Recargos TDC (+15%) y Diferencias (Sumados al Total General Bruto)
                </div>
                <div className="flex flex-wrap gap-3 mt-2 text-xs font-black">
                  <span className="bg-orange-100 dark:bg-orange-900/40 text-orange-800 dark:text-orange-300 px-3 py-1.5 rounded-xl border border-orange-200 dark:border-orange-800">
                    Recargo TDC (+15%): +${(metricas.totalRecargoTdcUsd || 0).toFixed(2)} (Bs. {(metricas.totalRecargoTdcBs || 0).toLocaleString('es-VE', {minimumFractionDigits: 2})})
                  </span>
                  <span className="bg-purple-100 dark:bg-purple-900/40 text-purple-800 dark:text-purple-300 px-3 py-1.5 rounded-xl border border-purple-200 dark:border-purple-800">
                    Sobrantes: +${(metricas.totalSobrantesUsd || 0).toFixed(2)}
                  </span>
                  <span className="bg-red-100 dark:bg-red-900/40 text-red-800 dark:text-red-300 px-3 py-1.5 rounded-xl border border-red-200 dark:border-red-800">
                    Faltantes: -${(metricas.totalFaltantesUsd || 0).toFixed(2)}
                  </span>
                </div>
              </div>
              <div className="bg-white dark:bg-slate-900 px-5 py-3 rounded-2xl border border-amber-200 dark:border-amber-800 text-left lg:text-right shrink-0 w-full lg:w-auto">
                <div className="text-[10px] font-black uppercase tracking-widest text-slate-500">Ajuste Neto al Total</div>
                <div className={`text-2xl font-black ${(metricas.ajusteNetoDiferenciasUsd || 0) >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                  {(metricas.ajusteNetoDiferenciasUsd || 0) >= 0 ? '+' : '-'}${Math.abs(metricas.ajusteNetoDiferenciasUsd || 0).toFixed(2)}
                </div>
              </div>
            </div>
          )}

          {verDinero && (
            <div className="bg-sky-600 text-white p-6 rounded-[2rem] shadow-md flex flex-col justify-center border-b-4 border-sky-800 relative overflow-hidden">
               <div className="relative z-10">
                 <div className="text-[10px] uppercase font-black tracking-widest opacity-80 text-sky-200 mb-1">Pagos Recibidos por Consignaciones ($)</div>
                 <div className="text-2xl lg:text-3xl font-black">${totalIngresosConsignacionesUsd.toFixed(2)}</div>
                 <div className="text-[11px] font-bold mt-2 text-sky-100">
                     Abonos y pagos recaudados en el rango de fechas seleccionado.
                 </div>
               </div>
               <Briefcase size={80} className="absolute -right-4 -bottom-4 opacity-10"/>
            </div>
          )}

          {verTotalInventario && (
            <div className="bg-slate-900 text-white p-6 rounded-[2rem] shadow-sm flex flex-col justify-center border-b-4 border-slate-950 relative overflow-hidden">
               <div className="relative z-10">
                 <div className="text-[10px] uppercase font-black tracking-widest text-slate-400 mb-1">Inventario Físico Restante Auditado ($)</div>
                 <div className="text-2xl lg:text-3xl font-black">${totalValInventario.toFixed(2)}</div>
                 <p className="text-[10px] text-slate-500 mt-1 font-semibold">* Suma base (Recepcion + Envios) descontando el total bruto de productos vendidos u obsequiados sin distorsión de ofertas.</p>
               </div>
               <Archive size={80} className="absolute -right-4 -bottom-4 opacity-10"/>
            </div>
          )}
        </div>
      )}

      {/* SECCIÓN ACTUALIZADA: CUENTAS POR COBRAR */}
      {verDinero && (
        <div className="bg-white dark:bg-slate-800 p-6 md:p-8 rounded-3xl shadow-sm border border-amber-200 dark:border-amber-800 transition-colors relative overflow-hidden">
          <div className="absolute inset-0 bg-amber-50/50 dark:bg-amber-900/10 pointer-events-none"></div>
          
          <div className="relative z-10">
             <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-6">
                <div className="flex items-center gap-3">
                  <div className="p-3 bg-amber-100 dark:bg-amber-900/40 text-amber-600 dark:text-amber-500 rounded-xl">
                    <AlertCircle size={24} />
                  </div>
                  <div>
                    <h3 className="text-xl font-black text-slate-800 dark:text-slate-100">Estado de Cuentas por Cobrar</h3>
                    <p className="text-xs font-bold text-slate-500 dark:text-slate-400 mt-1">Consignaciones con saldos pendientes (Se descuentan los abonos automáticamente)</p>
                  </div>
                </div>
                
                <div className="bg-amber-500 text-white px-6 py-3 rounded-2xl shadow-md text-center shrink-0 w-full md:w-auto">
                   <div className="text-[10px] font-black uppercase tracking-widest opacity-90 mb-0.5">Deuda Activa en Calle</div>
                   <div className="text-2xl font-black">${totalDeudaConsignaciones.toFixed(2)}</div>
                </div>
             </div>

             <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm bg-white dark:bg-slate-800">
               <table className="w-full text-left text-sm border-collapse min-w-[700px]">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-900 text-slate-500 dark:text-slate-400 border-b dark:border-slate-700">
                      <th className="p-4 font-black tracking-wide">Cliente</th>
                      <th className="p-4 font-black tracking-wide">Asesora Resp.</th>
                      <th className="p-4 font-black tracking-wide">Fecha Inicial</th>
                      <th className="p-4 font-black tracking-wide text-right">Total Facturado</th>
                      <th className="p-4 font-black tracking-wide text-right text-amber-700 dark:text-amber-500">Saldo Pendiente</th>
                    </tr>
                  </thead>
                  <tbody>
                    {consignacionesPendientes.length === 0 ? (
                       <tr><td colSpan="5" className="p-8 text-center text-slate-400 font-bold italic">¡Excelente! No hay deudas pendientes en calle por consignaciones.</td></tr>
                    ) : consignacionesPendientes.map((p) => {
                       const totalOriginal = parseFloat(p.totalFacturadoBase) || 0;
                       const saldo = parseFloat(p.saldoPendiente) || 0;
                       const porcentajePagado = totalOriginal > 0 ? ((totalOriginal - saldo) / totalOriginal) * 100 : 0;

                       return (
                         <tr key={p.id} className="border-b border-slate-100 dark:border-slate-700/50 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
                            <td className="p-4">
                               <div className="font-bold text-slate-800 dark:text-slate-200">{p.clienteNombre}</div>
                               <div className="text-xs text-slate-500 font-medium">{p.clienteTelefono}</div>
                            </td>
                            <td className="p-4">
                               <span className="font-bold text-slate-700 dark:text-slate-300">{p.asesora || 'Sin Asignar'}</span>
                            </td>
                            <td className="p-4 font-medium text-slate-600 dark:text-slate-400">
                               {p.fechaDespacho}
                            </td>
                            <td className="p-4 text-right font-bold text-slate-600 dark:text-slate-300">
                               ${totalOriginal.toFixed(2)}
                            </td>
                            <td className="p-4 text-right">
                               <div className="font-black text-lg text-amber-600 dark:text-amber-500">${saldo.toFixed(2)}</div>
                               <div className="w-full bg-slate-200 dark:bg-slate-700 rounded-full h-1.5 mt-2 overflow-hidden">
                                 <div className="bg-emerald-500 h-1.5 rounded-full" style={{ width: `${porcentajePagado}%` }}></div>
                               </div>
                               <div className="text-[9px] font-bold text-slate-400 mt-1 uppercase tracking-wider">{porcentajePagado.toFixed(0)}% Pagado</div>
                            </td>
                         </tr>
                       );
                    })}
                  </tbody>
               </table>
             </div>
          </div>
        </div>
      )}

      {verDinero && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="bg-white dark:bg-slate-800 p-6 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-sm flex items-center gap-4 transition-colors">
            <div className="w-14 h-14 bg-yellow-100 dark:bg-yellow-900/30 text-yellow-600 dark:text-yellow-500 rounded-2xl flex items-center justify-center shrink-0">
              <Store size={28}/>
            </div>
            <div>
              <div className="text-xs font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">MercadoLibre</div>
              <div className="font-black text-2xl text-slate-800 dark:text-slate-100">${metricas.mlUSD.toFixed(2)}</div>
              <div className="text-[11px] font-bold text-slate-400 mt-0.5">Bs. {metricas.mlVES.toLocaleString('es-VE', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-800 p-6 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-sm flex items-center gap-4 transition-colors">
            <div className="w-14 h-14 bg-pink-100 dark:bg-pink-900/30 text-pink-600 dark:text-pink-500 rounded-2xl flex items-center justify-center shrink-0">
              <Gift size={28}/>
            </div>
            <div>
              <div className="text-xs font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">Costo por Obsequios</div>
              <div className="font-black text-2xl text-slate-800 dark:text-slate-100">${metricas.regalosUSD.toFixed(2)}</div>
              <div className="text-[11px] font-bold text-slate-400 mt-0.5">Dinero en crédito/regalos</div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-800 p-6 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-sm flex items-center gap-4 transition-colors">
            <div className="w-14 h-14 bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-500 rounded-2xl flex items-center justify-center shrink-0">
              <Percent size={28}/>
            </div>
            <div>
              <div className="text-xs font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">Impacto Descuentos</div>
              <div className="font-black text-2xl text-slate-800 dark:text-slate-100">${metricas.descuentosUSD.toFixed(2)}</div>
              <div className="text-[11px] font-bold text-slate-400 mt-0.5">Diferencia Vs precio catálogo</div>
            </div>
          </div>
        </div>
      )}

      {/* AREA DE CONTROL DE VENTAS POR ASESORAS MODIFICADA */}
      {verDinero && (
        <div className="bg-white dark:bg-slate-800 p-6 md:p-8 rounded-3xl shadow-sm border border-slate-100 dark:border-slate-700 transition-colors">
           
           <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4 mb-6">
              <div className="flex items-center gap-2">
                <Users className="text-sky-600"/>
                <h3 className="text-xl font-black text-slate-800 dark:text-slate-100">Control de Ventas por Asesoras</h3>
              </div>
              <div className="w-full sm:w-64">
                 <label className="text-[10px] font-black uppercase text-slate-500 mb-1 block ml-1">Visualizar Asesora</label>
                 <select 
                   value={asesoraFiltro} 
                   onChange={(e) => setAsesoraFiltro(e.target.value)}
                   className="w-full p-2.5 text-xs font-bold rounded-xl border-2 border-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-white outline-none focus:border-sky-500 transition-colors"
                 >
                   {listadoAsesorasUnicas.map(as => (
                     <option key={as} value={as}>{as === 'todas' ? 'Todas las Asesoras' : as.toUpperCase()}</option>
                   ))}
                 </select>
              </div>
           </div>
           
           <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm">
             <table className="w-full text-left text-sm border-collapse min-w-[800px]">
                <thead>
                  <tr className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-b dark:border-slate-700">
                    <th className="p-4 font-black tracking-wide text-center w-[60px]">N°</th>
                    <th className="p-4 font-black tracking-wide w-[140px]">Fecha / Origen</th>
                    <th className="p-4 font-black tracking-wide">Cliente y Teléfono</th>
                    <th className="p-4 font-black tracking-wide text-right">Monto Facturado ($ / Bs.)</th>
                  </tr>
                </thead>
                <tbody>
                   {ventasPorAsesoraFiltradas.length === 0 ? (
                      <tr><td colSpan="4" className="p-8 text-center text-slate-400 font-bold italic">No hay ventas registradas para la selección actual.</td></tr>
                   ) : ventasPorAsesoraFiltradas.map((asesora) => (
                      <React.Fragment key={asesora.nombre}>
                         <tr className="bg-sky-50 dark:bg-sky-900/30 border-y border-sky-100 dark:border-sky-800/50">
                            <td colSpan="4" className="p-4">
                               <div className="flex flex-col xl:flex-row justify-between xl:items-center gap-3">
                                  <span className="font-black text-lg text-sky-800 dark:text-sky-300 uppercase tracking-tighter">{asesora.nombre}</span>
                                  
                                  <div className="flex flex-wrap gap-3 text-xs font-bold text-slate-600 dark:text-slate-300">
                                     <div className="bg-purple-50 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300 px-3 py-1.5 rounded-lg border border-purple-200 dark:border-purple-800/50 shadow-sm flex flex-col justify-center">
                                        <span>Zelle: ${asesora.totalZelle.toFixed(2)}</span>
                                     </div>
                                     <div className="bg-amber-50 dark:bg-amber-900/30 text-amber-800 dark:text-amber-300 px-3 py-1.5 rounded-lg border border-amber-200 dark:border-amber-800/50 shadow-sm flex flex-col justify-center">
                                        <span>Binance: ${(asesora.totalBinance || 0).toFixed(2)}</span>
                                     </div>
                                     <div className="bg-white dark:bg-slate-800 px-3 py-1.5 rounded-lg border dark:border-slate-700 shadow-sm flex flex-col gap-0.5">
                                        <div>Bolívares / Efectivo: <span className="text-slate-900 dark:text-white">${asesora.totalUsd.toFixed(2)}</span></div>
                                        <div className="text-[10px] font-medium text-slate-500">Sin envíos: ${(asesora.totalUsd - asesora.enviosUsd).toFixed(2)}</div>
                                     </div>
                                     <div className="bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 px-3 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800/50 shadow-sm flex flex-col gap-0.5">
                                        <div>Bs. {asesora.totalVes.toLocaleString('es-VE', {minimumFractionDigits:2})}</div>
                                        <div className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">Sin envíos: Bs. {(asesora.totalVes - asesora.enviosVes).toLocaleString('es-VE', {minimumFractionDigits:2})}</div>
                                     </div>
                                  </div>
                               </div>
                            </td>
                         </tr>
                         {asesora.clientes.map((c, i) => (
                            <tr key={i} className="border-b border-slate-100 dark:border-slate-700/50 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
                               <td className="p-4 text-center font-bold text-slate-400 dark:text-slate-500">
                                  {i + 1}
                               </td>
                               <td className="p-4 font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                  <div className="font-bold text-slate-700 dark:text-slate-200">{c.fechaPedido}</div>
                                  <div className="mt-1">
                                     <span className="bg-indigo-50 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border border-indigo-100 dark:border-indigo-800/40 block w-max">
                                        {c.origen}
                                     </span>
                                  </div>
                               </td>
                               <td className="p-4">
                                  <div className="font-bold text-slate-800 dark:text-slate-200">{c.nombre}</div>
                                  <div className="text-xs text-slate-500 font-medium">{c.telefono}</div>
                                  {c.etiquetasPago?.length > 0 && (
                                    <div className="flex flex-wrap gap-1 mt-1.5">
                                      {c.etiquetasPago.map((tag, idxTag) => (
                                        <span key={idxTag} className="text-[9px] font-bold bg-teal-50 dark:bg-teal-900/30 text-teal-800 dark:text-teal-300 px-1.5 py-0.5 rounded border border-teal-200 dark:border-teal-800">
                                          {tag}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                               </td>
                               <td className="p-4 text-right flex flex-col items-end gap-0.5 justify-center">
                                  <div>
                                     <span className={`font-black text-base ${c.esHibrido ? 'text-teal-700 dark:text-teal-400' : (c.metodoPagoCodigo === 'ZELLE' || c.moneda === 'ZELLE') ? 'text-purple-600 dark:text-purple-400' : (c.metodoPagoCodigo === 'BINANCE' || c.moneda === 'BINANCE') ? 'text-amber-700 dark:text-amber-400' : 'text-slate-800 dark:text-slate-200'}`}>
                                        ${c.montoUsd.toFixed(2)}
                                     </span>
                                     {c.esHibrido ? (
                                       <span className="ml-2 text-[9px] bg-teal-100 text-teal-800 dark:bg-teal-900/50 dark:text-teal-300 px-1.5 py-0.5 rounded font-black border border-teal-200 dark:border-teal-800">HÍBRIDO</span>
                                     ) : (c.metodoPagoCodigo === 'ZELLE' || (!c.metodoPagoCodigo && c.moneda === 'ZELLE')) ? (
                                       <span className="ml-2 text-[9px] bg-purple-100 text-purple-700 dark:bg-purple-900/50 px-1.5 py-0.5 rounded font-black border border-purple-200 dark:border-purple-800">ZELLE</span>
                                     ) : (c.metodoPagoCodigo === 'BINANCE' || (!c.metodoPagoCodigo && c.moneda === 'BINANCE')) ? (
                                       <span className="ml-2 text-[9px] bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300 px-1.5 py-0.5 rounded font-black border border-amber-200 dark:border-amber-800">BINANCE</span>
                                     ) : c.metodoPagoLabel ? (
                                       <span className="ml-2 text-[9px] bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-300 px-1.5 py-0.5 rounded font-black border border-sky-200 dark:border-sky-800 uppercase">{c.metodoPagoLabel}</span>
                                     ) : null}
                                  </div>
                                  <div className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                                     {!c.esHibrido && (c.metodoPagoCodigo === 'ZELLE' || c.metodoPagoCodigo === 'BINANCE' || (!c.metodoPagoCodigo && (c.moneda === 'ZELLE' || c.moneda === 'BINANCE'))) && c.montoVes <= 0 ? '-' : `Bs. ${c.montoVes.toLocaleString('es-VE', {minimumFractionDigits:2})}`}
                                  </div>
                                  {c.recargoTdcUsd > 0 && (
                                     <div className="text-[9px] font-bold text-orange-700 dark:text-orange-300 uppercase tracking-widest bg-orange-50 dark:bg-orange-900/30 px-2 py-0.5 rounded border border-orange-200 dark:border-orange-800/50 w-max mt-0.5">
                                        TDC +15%: +${c.recargoTdcUsd.toFixed(2)}
                                     </div>
                                  )}
                                  {c.sobranteUsd > 0 && (
                                     <div className="text-[9px] font-bold text-purple-700 dark:text-purple-300 uppercase tracking-widest bg-purple-50 dark:bg-purple-900/30 px-2 py-0.5 rounded border border-purple-200 dark:border-purple-800/50 w-max mt-0.5">
                                        + Sobrante: ${c.sobranteUsd.toFixed(2)}
                                     </div>
                                  )}
                                  {c.faltanteUsd > 0 && (
                                     <div className="text-[9px] font-bold text-red-700 dark:text-red-300 uppercase tracking-widest bg-red-50 dark:bg-red-900/30 px-2 py-0.5 rounded border border-red-200 dark:border-red-800/50 w-max mt-0.5">
                                        - Faltante: ${c.faltanteUsd.toFixed(2)}
                                     </div>
                                  )}
                                  {c.costoEnvio > 0 && (
                                     <div className="text-[9px] font-bold text-orange-600 dark:text-orange-400 uppercase tracking-widest bg-orange-50 dark:bg-orange-900/30 px-2 py-0.5 rounded border border-orange-200 dark:border-orange-800/50 w-max mt-1">
                                        Incluye Envío: ${c.costoEnvio.toFixed(2)}
                                     </div>
                                  )}
                                  {c.creditoRegalo > 0 && (
                                     <div className="text-[9px] font-bold text-pink-600 dark:text-pink-400 uppercase tracking-widest bg-pink-50 dark:bg-pink-900/30 px-2 py-0.5 rounded border border-pink-200 dark:border-pink-800/50 w-max mt-0.5">
                                        Crédito: -${c.creditoRegalo.toFixed(2)}
                                     </div>
                                  )}
                               </td>
                            </tr>
                         ))}
                      </React.Fragment>
                   ))}
                </tbody>
             </table>
           </div>
        </div>
      )}

      {/* NUEVO: PROMEDIO DE VENTAS (VELOCIDAD) */}
      <div className="bg-white dark:bg-slate-800 p-6 md:p-8 rounded-3xl shadow-sm border border-slate-100 dark:border-slate-700 transition-colors">
         <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-6 gap-3">
           <h3 className="text-xl font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
             <Activity className="text-sky-600"/> Promedio de Ventas (Velocidad)
           </h3>
           <div className="text-xs font-bold bg-sky-50 dark:bg-sky-900/30 text-sky-700 dark:text-sky-400 px-3 py-1.5 rounded-lg border border-sky-200 dark:border-sky-800">
             Calculado sobre {diasSeleccionados} {diasSeleccionados === 1 ? 'día' : 'días'}
           </div>
         </div>
         
         <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-4">
            {dataProductos.length === 0 ? (
               <div className="col-span-full p-4 text-center text-slate-400 italic font-bold">No hay datos suficientes en este rango.</div>
            ) : dataProductos.slice(0, 10).map((prod) => (
               <div key={`avg-${prod.key}`} className="bg-slate-50 dark:bg-slate-900/50 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 flex flex-col justify-between items-center text-center hover:border-sky-300 transition-colors shadow-sm relative overflow-hidden">
                  <div className="absolute top-0 left-0 w-full h-1 bg-sky-500"></div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 font-black uppercase mb-3 line-clamp-2 h-8 flex items-center justify-center w-full leading-tight">
                    {prod.key.replace('|', ' - ')}
                  </div>
                  <div className="text-3xl font-black text-sky-600 dark:text-sky-400">
                    {prod.promedioDiario}
                  </div>
                  <div className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-1">
                    Uds / Día
                  </div>
                  <div className="text-[10px] font-bold text-slate-600 dark:text-slate-300 mt-3 bg-white dark:bg-slate-800 w-full rounded-lg py-1.5 border border-slate-100 dark:border-slate-700">
                     Total: {prod.cantidad}
                  </div>
               </div>
            ))}
         </div>
      </div>

      {/* TOP 10 PRODUCTOS */}
      <div className="bg-white dark:bg-slate-800 p-6 md:p-8 rounded-3xl shadow-sm border border-slate-100 dark:border-slate-700 transition-colors">
         <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-6 gap-3">
           <h3 className="text-xl font-black text-slate-800 dark:text-slate-100 flex items-center gap-2"><Sparkles className="text-sky-600"/> Top 10 Productos Más Vendidos</h3>
         </div>
         
         <div className="flex flex-col divide-y divide-slate-100 dark:divide-slate-700/50">
            {topProductos.length === 0 ? (
               <div className="p-8 text-center text-slate-400 font-bold italic">No hay ventas registradas en las fechas seleccionadas.</div>
            ) : topProductos.map((prod, idx) => (
               <div key={prod.key} className="flex flex-col sm:flex-row items-start sm:items-center justify-between p-4 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors rounded-xl gap-4">
                  <div className="flex items-center gap-3 w-full sm:w-1/2">
                     <div className="w-8 h-8 rounded-full bg-sky-100 dark:bg-sky-900 text-sky-600 dark:text-sky-400 flex items-center justify-center font-black text-sm shrink-0">{idx + 1}</div>
                     <span className="font-bold text-slate-800 dark:text-slate-100 text-sm sm:text-base leading-tight">{prod.key.replace('|', ' - ')}</span>
                  </div>
                  
                  <div className="flex w-full sm:w-1/2 justify-between sm:justify-end items-center gap-6 pl-11 sm:pl-0">
                     <div className="text-center sm:text-right">
                        <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest sm:hidden mb-0.5">Unidades</div>
                        <div className="font-black text-sky-600 dark:text-sky-400 text-lg sm:text-xl">{prod.cantidad}</div>
                     </div>
                     {verDinero && (
                       <div className="text-right">
                          <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest sm:hidden mb-0.5">Ingreso Bruto</div>
                          <div className="font-black text-emerald-600 dark:text-emerald-400 text-lg sm:text-xl">${prod.valor.toFixed(2)}</div>
                       </div>
                     )}
                  </div>
               </div>
            ))}
         </div>
      </div>
    </div>
  );
}