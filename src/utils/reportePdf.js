import {
  round2,
  analizarPagoPedido,
  tieneDesglosePagos,
  getEtiquetasPagoPedido
} from './pagos.js';

export const MESES_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre'
];

export function getFechaCaracas(timestamp = Date.now()) {
  return new Date(new Date(timestamp).toLocaleString('en-US', { timeZone: 'America/Caracas' }));
}

export function esPedidoValidoParaReporte(p) {
  return (
    p &&
    p.status !== 'Pendiente' &&
    p.status !== 'Rechazado' &&
    p.status !== 'Anulado' &&
    !p.esPublico
  );
}

/**
 * Obtiene la fecha operativa DD/MM/YYYY de un pedido para reportes:
 * - Pedidos normales: fechaDespacho
 * - Abonos: fechaValidacion (o fechaCreacion en hora Caracas como respaldo)
 */
export function getFechaOperativaPedido(p) {
  if (p?.esAbono) {
    if (p.fechaValidacion) return p.fechaValidacion;
    if (p.fechaCreacion) {
      const pTime = getFechaCaracas(p.fechaCreacion);
      return `${String(pTime.getDate()).padStart(2, '0')}/${String(pTime.getMonth() + 1).padStart(2, '0')}/${pTime.getFullYear()}`;
    }
  }
  return p?.fechaDespacho || '';
}

/**
 * Filtra pedidos validados que corresponden a un mes y año específicos (monthIndex: 0-11).
 */
export function filtrarPedidosPorMes(pedidos = [], year, monthIndex) {
  const mesStr = String(monthIndex + 1).padStart(2, '0');
  const anoStr = String(year);

  return pedidos.filter((p) => {
    if (!esPedidoValidoParaReporte(p)) return false;
    const fechaCmp = getFechaOperativaPedido(p);
    const [, dMes, dAno] = String(fechaCmp || '').split('/');
    return dMes === mesStr && dAno === anoStr;
  });
}

/**
 * Calcula los ingresos de caja por consignaciones correspondientes a un mes y año (monthIndex: 0-11).
 */
export function calcularIngresosConsignacionesPorMes(abonosCaja = [], year, monthIndex) {
  return abonosCaja
    .filter((a) => {
      let aTime = 0;
      if (a.fecha) {
        if (a.fecha.seconds) aTime = a.fecha.seconds * 1000;
        else if (typeof a.fecha === 'number') aTime = a.fecha;
        else aTime = new Date(a.fecha).getTime();
      }
      if (!aTime) return false;
      const aDate = getFechaCaracas(aTime);
      return aDate.getMonth() === monthIndex && aDate.getFullYear() === year;
    })
    .filter((a) => a.concepto && a.concepto.includes('Consignación'))
    .reduce((acc, curr) => acc + (parseFloat(curr.monto) || 0), 0);
}

/**
 * Calcula el rango de timestamps (con margen) para consultar un mes por fechaCreacion en Firestore.
 * Usa hora fija de Venezuela (UTC-4) y un margen de días para capturar pedidos creados al cierre
 * del mes anterior cuyo despacho quedó pautado para inicios del mes consultado.
 */
export function getRangoTimestampsMes(year, monthIndex, diasMargenInicio = 5, diasMargenFin = 3) {
  const mesStr = String(monthIndex + 1).padStart(2, '0');
  const ultimoDia = new Date(year, monthIndex + 1, 0).getDate();
  const ultimoDiaStr = String(ultimoDia).padStart(2, '0');

  const inicioMes = new Date(`${year}-${mesStr}-01T00:00:00-04:00`).getTime();
  const finMes = new Date(`${year}-${mesStr}-${ultimoDiaStr}T23:59:59-04:00`).getTime();
  const msDia = 24 * 60 * 60 * 1000;

  return {
    tsInicio: inicioMes - diasMargenInicio * msDia,
    tsFin: finMes + diasMargenFin * msDia
  };
}

/**
 * Calcula todas las métricas financieras de un listado de pedidos filtrados.
 */
export function calcularMetricasReporte(pedidosFiltrados = [], catalogo = []) {
  let ventasVES = 0;
  let ventasZelle = 0;
  let ventasBinance = 0;
  let mlUSD = 0;
  let mlVES = 0;
  let regalosUSD = 0;
  let descuentosUSD = 0;
  let totalBrutoGeneralUsd = 0;
  let totalFacturadoBaseUsd = 0;
  let totalCobroEnviosUsd = 0;
  let totalAbonosPurosUsd = 0;

  let ventasEnviosUsd = 0;
  let ventasDeliveryUsd = 0;
  let ventasTiendaUsd = 0;

  let totalDeliveryCobroUsd = 0;
  let totalEnviosNacionalesCobroUsd = 0;

  let totalEfectivoTienda = 0;
  let totalEfectivoBs = 0;
  let totalEfectivoBsUsd = 0;
  let totalPuntoTiendaBs = 0;
  let totalTarjetaCreditoBs = 0;
  let totalVueltosDados = 0;
  let totalVueltosBs = 0;
  let totalVueltosBsUsd = 0;

  let totalPuntosTDCUsd = 0;
  let transfPagoMovilBs = 0;
  let transfPagoMovilUsd = 0;

  let totalRecargoTdcBs = 0;
  let totalRecargoTdcUsd = 0;
  let totalSobrantesUsd = 0;
  let totalFaltantesUsd = 0;

  pedidosFiltrados.forEach((p) => {
    let valorVentaUsd = 0;
    if (p.carritoObj) {
      Object.entries(p.carritoObj).forEach(([key, qty]) => {
        if (p.preciosPersonalizados?.[key]) {
          valorVentaUsd += parseFloat(p.preciosPersonalizados[key]) * qty;
        } else {
          const [n, pr] = key.split('|');
          catalogo.forEach((cat) =>
            cat.productos.forEach((prod) => {
              if (prod.nombre === n) {
                const idx = prod.presentaciones.indexOf(pr);
                if (idx >= 0 && prod.precios) {
                  valorVentaUsd += prod.precios[idx] * qty;
                }
              }
            })
          );
        }
      });
    }

    let valorObsequiosUsd = 0;
    if (p.carritoObsequiosObj) {
      Object.entries(p.carritoObsequiosObj).forEach(([key, qty]) => {
        const [n, pr] = key.split('|');
        catalogo.forEach((cat) =>
          cat.productos.forEach((prod) => {
            if (prod.nombre === n) {
              const idx = prod.presentaciones.indexOf(pr);
              if (idx >= 0 && prod.precios) {
                valorObsequiosUsd += prod.precios[idx] * qty;
              }
            }
          })
        );
      });
    }

    const creditoRegalo = parseFloat(p.montoCreditoRegaloUsd) || 0;

    if (p.esRegalo) {
      regalosUSD += valorVentaUsd + valorObsequiosUsd;
    } else {
      const pago = analizarPagoPedido(p);
      const mBaseUsd = pago.montoPedidoUsd;
      const mRealUsd = pago.totalRecaudadoUsd;
      const costoEnvio = parseFloat(p.costoEnvio) || 0;

      regalosUSD += valorObsequiosUsd + creditoRegalo;

      if (p.tipoDespacho === 'Delivery') {
        ventasDeliveryUsd += mRealUsd;
        totalDeliveryCobroUsd += costoEnvio;
      } else if (p.tipoDespacho === 'Tienda' || p.tipoDespacho === 'Entrega en tienda') {
        ventasTiendaUsd += mRealUsd;
      } else {
        ventasEnviosUsd += mRealUsd;
        totalEnviosNacionalesCobroUsd += costoEnvio;
      }

      // Desglose por todos los canales (para Nacional, Tienda y Delivery)
      totalEfectivoTienda += pago.efectivoUsd;
      totalEfectivoBs += pago.efectivoBs;
      totalEfectivoBsUsd += pago.efectivoBsUsd;
      totalPuntoTiendaBs += pago.puntoVentaBs;
      totalTarjetaCreditoBs += pago.tarjetaCreditoBs;
      totalVueltosDados += pago.vueltoUsd;
      totalVueltosBs += pago.vueltoBs;
      totalVueltosBsUsd += pago.vueltoBsUsd;

      totalPuntosTDCUsd += pago.puntosTdcUsd;
      transfPagoMovilBs += pago.pagoMovilBs;
      transfPagoMovilUsd += pago.pagoMovilUsd;

      ventasZelle += pago.zelleUsd;
      ventasBinance += pago.binanceUsd;
      ventasVES += pago.ventasVesBruto;

      totalRecargoTdcBs += pago.recargoTdcBs;
      totalRecargoTdcUsd += pago.recargoTdcUsd;
      totalSobrantesUsd += pago.sobranteUsd;
      totalFaltantesUsd += pago.faltanteUsd;

      totalBrutoGeneralUsd += mRealUsd;
      totalFacturadoBaseUsd += mBaseUsd;
      totalCobroEnviosUsd += costoEnvio;
      if (p.esAbono) totalAbonosPurosUsd += mBaseUsd;

      if (p.esMercadoLibre) {
        mlUSD += mRealUsd;
        mlVES += pago.ventasVesNeto;
      }

      // Impacto descuentos: comparado contra el monto facturado base (sin distorsión de sobrante/faltante/TDC)
      const diferenciaReal = valorVentaUsd + costoEnvio - (mBaseUsd + creditoRegalo);
      if (diferenciaReal > 0 && !p.esAbono) descuentosUSD += diferenciaReal;
    }
  });

  // Ventas Netas (Solo Productos) se mantiene sobre la venta base real sin recargos TDC ni diferencias
  const totalNetoProductosUsd =
    totalFacturadoBaseUsd - totalCobroEnviosUsd - totalAbonosPurosUsd;
  const ventasVESNeto = ventasVES - totalVueltosBs;
  const transfPagoMovilNetoBs = transfPagoMovilBs - totalVueltosBs;
  const transfPagoMovilNetoUsd = transfPagoMovilUsd - totalVueltosBsUsd;
  const ajusteNetoDiferenciasUsd =
    totalRecargoTdcUsd + totalSobrantesUsd - totalFaltantesUsd;

  return {
    ventasVES,
    ventasVESNeto,
    ventasZelle,
    ventasBinance,
    mlUSD,
    mlVES,
    regalosUSD,
    descuentosUSD,
    totalBrutoGeneralUsd,
    totalFacturadoBaseUsd,
    totalCobroEnviosUsd,
    totalAbonosPurosUsd,
    totalNetoProductosUsd,
    totalEfectivoTienda,
    totalEfectivoBs,
    totalEfectivoBsUsd,
    totalPuntoTiendaBs,
    totalTarjetaCreditoBs,
    totalVueltosDados,
    totalVueltosBs,
    totalVueltosBsUsd,
    ventasEnviosUsd,
    ventasDeliveryUsd,
    ventasTiendaUsd,
    totalPuntosTDCUsd,
    transfPagoMovilBs,
    transfPagoMovilUsd,
    transfPagoMovilNetoBs,
    transfPagoMovilNetoUsd,
    totalDeliveryCobroUsd,
    totalEnviosNacionalesCobroUsd,
    totalRecargoTdcBs,
    totalRecargoTdcUsd,
    totalSobrantesUsd,
    totalFaltantesUsd,
    ajusteNetoDiferenciasUsd
  };
}

/**
 * Agrupa ventas y clientes atendidos por asesora.
 * Mantiene los totales comisionables sobre el valor base del pedido (sin distorsionar con TDC +15% ni sobrantes/faltantes),
 * adjuntando metadatos informativos de pagos híbridos, recargos y diferencias para total transparencia.
 */
export function calcularVentasPorAsesora(pedidosFiltrados = []) {
  const map = {};
  pedidosFiltrados.forEach((p) => {
    if (p.esRegalo) return;
    const as = p.asesora || 'Sin Asignar';
    if (!map[as]) {
      map[as] = {
        nombre: as,
        totalUsd: 0,
        totalVes: 0,
        totalZelle: 0,
        totalBinance: 0,
        enviosUsd: 0,
        enviosVes: 0,
        totalEnviosGeneralUsd: 0,
        totalRecargoTdcUsd: 0,
        totalSobrantesUsd: 0,
        totalFaltantesUsd: 0,
        clientes: []
      };
    }

    const pago = analizarPagoPedido(p);
    const montoBaseUsd = pago.montoPedidoUsd;
    const costoEnvio = parseFloat(p.costoEnvio) || 0;
    const tasa = pago.tasa;

    let baseZelle = 0;
    let baseBinance = 0;
    let baseOtrosUsd = 0;

    if (pago.esHibrido || tieneDesglosePagos(p)) {
      baseZelle = Math.min(pago.zelleUsd, montoBaseUsd);
      baseBinance = Math.min(pago.binanceUsd, Math.max(0, montoBaseUsd - baseZelle));
      baseOtrosUsd = Math.max(0, montoBaseUsd - baseZelle - baseBinance);
    } else if (pago.moneda === 'ZELLE') {
      baseZelle = montoBaseUsd;
    } else if (pago.moneda === 'BINANCE') {
      baseBinance = montoBaseUsd;
    } else {
      baseOtrosUsd = montoBaseUsd;
    }

    const baseOtrosVes =
      baseOtrosUsd > 0
        ? !pago.esHibrido && !tieneDesglosePagos(p) && (p.montoVes || 0) > 0
          ? p.montoVes
          : tasa > 0
            ? baseOtrosUsd * tasa
            : 0
        : 0;

    const enviosOtrosUsd = Math.min(costoEnvio, baseOtrosUsd);
    const enviosOtrosVes =
      baseOtrosUsd > 0
        ? enviosOtrosUsd * (baseOtrosVes / baseOtrosUsd)
        : tasa > 0
          ? enviosOtrosUsd * tasa
          : 0;

    map[as].totalZelle += baseZelle;
    map[as].totalBinance += baseBinance;
    map[as].totalUsd += baseOtrosUsd;
    map[as].totalVes += baseOtrosVes;
    map[as].enviosUsd += enviosOtrosUsd;
    map[as].enviosVes += enviosOtrosVes;
    map[as].totalEnviosGeneralUsd += costoEnvio;
    map[as].totalRecargoTdcUsd += pago.recargoTdcUsd;
    map[as].totalSobrantesUsd += pago.sobranteUsd;
    map[as].totalFaltantesUsd += pago.faltanteUsd;

    map[as].clientes.push({
      nombre: p.clienteNombre,
      telefono: p.clienteTelefono,
      montoUsd: montoBaseUsd,
      montoVes: baseOtrosVes,
      moneda: pago.moneda,
      esHibrido: pago.esHibrido,
      metodoPagoCodigo: pago.metodoPagoCodigo,
      metodoPagoLabel: pago.metodoPagoLabel,
      etiquetasPago: pago.esHibrido || tieneDesglosePagos(p) ? getEtiquetasPagoPedido(pago) : [],
      recargoTdcUsd: round2(pago.recargoTdcUsd),
      sobranteUsd: round2(pago.sobranteUsd),
      faltanteUsd: round2(pago.faltanteUsd),
      totalRecaudadoUsd: round2(pago.totalRecaudadoUsd),
      origen: p.esAbono ? 'ABONO A DEUDA' : p.origenPedido || 'Sin Origen',
      costoEnvio,
      tipoDespacho: p.tipoDespacho || 'Nacional',
      creditoRegalo: parseFloat(p.montoCreditoRegaloUsd) || 0,
      fechaPedido: p.esAbono
        ? p.fechaValidacion || p.fechaDespacho
        : p.fechaDespacho || 'Sin Fecha'
    });
  });

  const ordenado = Object.values(map).sort(
    (a, b) =>
      b.totalUsd + b.totalZelle + b.totalBinance - (a.totalUsd + a.totalZelle + a.totalBinance)
  );
  ordenado.forEach((as) => as.clientes.reverse());

  return ordenado;
}

/**
 * Construye el documento HTML completo del Reporte de Ventas y Abonos listo para Guardar como PDF.
 */
export function generarHtmlReportePdf({
  periodoEtiqueta,
  pedidosFiltrados = [],
  metricas,
  ventasPorAsesora = [],
  totalIngresosConsignacionesUsd = 0,
  consignacionesPendientes = [],
  catalogo = [],
  brandLogo = '',
  esArchivoHistorico = false
}) {
  const productosDetallados = {};
  pedidosFiltrados.forEach((p) => {
    if (p.esRegalo || p.esAbono) return;

    const descuentoAsesora = p.descuentoPorcentaje || 0;
    const descuentoGlobal = p.descuentoGlobalAplicado || 0;
    const descuentoRealAplicado = Math.max(descuentoAsesora, descuentoGlobal);

    const procesarParaPDF = (carrito, esObsequio) => {
      if (!carrito) return;
      Object.entries(carrito).forEach(([key, qty]) => {
        const keyPdf = esObsequio ? `${key} (OBSEQUIO)` : key;

        if (!productosDetallados[keyPdf]) {
          productosDetallados[keyPdf] = {
            nombre: keyPdf.replace('|', ' - '),
            unidadesEnvios: 0,
            unidadesRecepcion: 0,
            valorRealUsd: 0
          };
        }

        if (
          p.tipoDespacho === 'Delivery' ||
          p.tipoDespacho === 'Tienda' ||
          p.tipoDespacho === 'Entrega en tienda'
        ) {
          productosDetallados[keyPdf].unidadesRecepcion += qty;
        } else {
          productosDetallados[keyPdf].unidadesEnvios += qty;
        }

        if (!esObsequio) {
          let precioConDescuento = 0;
          if (p.preciosPersonalizados?.[key]) {
            precioConDescuento = parseFloat(p.preciosPersonalizados[key]);
          } else {
            const [n, pr] = key.split('|');
            let precioUnitarioCata = 0;
            catalogo.forEach((c) =>
              c.productos.forEach((prod) => {
                if (prod.nombre === n) {
                  const idx = prod.presentaciones.indexOf(pr);
                  if (idx >= 0) precioUnitarioCata = prod.precios[idx] || 0;
                }
              })
            );
            precioConDescuento = precioUnitarioCata;
            if (descuentoRealAplicado > 0) {
              precioConDescuento =
                precioUnitarioCata - precioUnitarioCata * (descuentoRealAplicado / 100);
            }
          }
          productosDetallados[keyPdf].valorRealUsd += precioConDescuento * qty;
        }
      });
    };

    procesarParaPDF(p.carritoObj, false);
    procesarParaPDF(p.carritoObsequiosObj, true);
  });

  const listaProductosPDF = Object.values(productosDetallados).sort(
    (a, b) =>
      b.unidadesEnvios + b.unidadesRecepcion - (a.unidadesEnvios + a.unidadesRecepcion)
  );

  const pedidosEnviosNacionales = pedidosFiltrados.filter(
    (p) =>
      p.tipoDespacho !== 'Delivery' &&
      p.tipoDespacho !== 'Tienda' &&
      p.tipoDespacho !== 'Entrega en tienda'
  );
  const pedidosEntregasTienda = pedidosFiltrados.filter(
    (p) => p.tipoDespacho === 'Tienda' || p.tipoDespacho === 'Entrega en tienda'
  );
  const pedidosDelivery = pedidosFiltrados.filter((p) => p.tipoDespacho === 'Delivery');

  const cajaFisicaUsd = metricas.totalEfectivoTienda - metricas.totalVueltosDados;
  const cajaFisicaBs = metricas.totalEfectivoBs;
  const totalPuntosTDC = metricas.totalPuntoTiendaBs + metricas.totalTarjetaCreditoBs;
  const ventasVesNeto =
    metricas.ventasVESNeto !== undefined
      ? metricas.ventasVESNeto
      : metricas.ventasVES - metricas.totalVueltosBs;
  const ventasBinance = metricas.ventasBinance || 0;
  const totalRecargoTdcUsd = metricas.totalRecargoTdcUsd || 0;
  const totalRecargoTdcBs = metricas.totalRecargoTdcBs || 0;
  const totalSobrantesUsd = metricas.totalSobrantesUsd || 0;
  const totalFaltantesUsd = metricas.totalFaltantesUsd || 0;
  const ajusteNetoDiferenciasUsd =
    metricas.ajusteNetoDiferenciasUsd !== undefined
      ? metricas.ajusteNetoDiferenciasUsd
      : totalRecargoTdcUsd + totalSobrantesUsd - totalFaltantesUsd;

  const tituloDoc = `Reporte de Ventas Bluher Sys - ${periodoEtiqueta}`;

  let html = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8" />
        <title>${tituloDoc}</title>
        <style>
          @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;700;900&display=swap');
          body { font-family: 'Inter', sans-serif; padding: 40px; color: #1e293b; max-width: 900px; margin: 0 auto; }
          .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 3px solid #0ea5e9; padding-bottom: 20px; margin-bottom: 30px; }
          .logo { height: 60px; object-fit: contain; }
          h1 { color: #0f172a; font-weight: 900; margin: 0; font-size: 24px; text-transform: uppercase; }
          .archive-badge { display: inline-block; margin-top: 6px; background: #e0f2fe; color: #0369a1; border: 1px solid #bae6fd; padding: 3px 10px; border-radius: 999px; font-size: 10px; font-weight: 900; text-transform: uppercase; letter-spacing: 0.6px; }

          .dashboard-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 15px; margin-bottom: 15px; }
          .dashboard-grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 15px; margin-bottom: 15px; }
          .card { border-radius: 16px; padding: 18px; box-sizing: border-box; position: relative; overflow: hidden; }
          .card-shadow { box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1); }
          .card-border { border: 1px solid #e2e8f0; background: #ffffff; }

          .bg-dark { background: #0f172a; color: white; border-bottom: 4px solid #020617; }
          .bg-orange { background: #ea580c; color: white; border-bottom: 4px solid #9a3412; }
          .bg-emerald { background: #059669; color: white; border-bottom: 4px solid #065f46; }
          .bg-blue-consign { background: #0284c7; color: white; border-bottom: 4px solid #0369a1; }

          .bg-light-green { background: #ecfdf5; color: #064e3b; border-bottom: 4px solid #6ee7b7; }
          .bg-light-cyan { background: #f0fdfa; color: #134e4a; border-bottom: 4px solid #5eead4; }
          .bg-light-indigo { background: #eef2ff; color: #312e81; border-bottom: 4px solid #a5b4fc; }

          .bg-purple { background: #6b21a8; color: white; border-bottom: 4px solid #3b0764; }
          .bg-amber { background: #d97706; color: white; border-bottom: 4px solid #92400e; }
          .bg-light-amber { background: #fffbeb; color: #78350f; border-bottom: 4px solid #fcd34d; }
          .bg-light-slate { background: #f8fafc; color: #0f172a; border-bottom: 4px solid #cbd5e1; }
          .dashboard-grid-2 { display: grid; grid-template-columns: repeat(2, 1fr); gap: 15px; margin-bottom: 15px; }

          .kpi-title { font-size: 10px; text-transform: uppercase; font-weight: 900; letter-spacing: 0.5px; margin-bottom: 6px; }
          .kpi-value { font-size: 24px; font-weight: 900; margin: 0; }
          .kpi-sub { font-size: 10px; font-weight: 700; margin-top: 8px; opacity: 0.8; line-height: 1.4; }

          .flex-row { display: flex; align-items: center; gap: 12px; }
          .icon-box { width: 40px; height: 40px; border-radius: 12px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
          .icon-orange { background: #ffedd5; color: #ea580c; }
          .icon-blue { background: #e0f2fe; color: #0284c7; }
          .icon-indigo { background: #e0e7ff; color: #4f46e5; }

          h2 { font-size: 14px; font-weight: 900; border-left: 4px solid #0ea5e9; padding-left: 8px; margin-top: 40px; color: #0f172a; text-transform: uppercase; }
          table { width: 100%; border-collapse: collapse; margin-top: 15px; font-size: 11px; }
          th, td { border-bottom: 1px solid #e2e8f0; padding: 12px 8px; text-align: left; vertical-align: top; }
          th { background-color: #f1f5f9; color: #475569; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; }
          .products-list { color: #475569; line-height: 1.5; }
          .zelle-tag { background: #f3e8ff; color: #6b21a8; font-weight: bold; padding: 2px 6px; border-radius: 4px; font-size: 9px; }
          .binance-tag { background: #fef3c7; color: #92400e; font-weight: bold; padding: 2px 6px; border-radius: 4px; font-size: 9px; }
          .hibrido-tag { background: #ccfbf1; color: #115e59; font-weight: bold; padding: 2px 6px; border-radius: 4px; font-size: 9px; }
          .metodo-tag { background: #e0f2fe; color: #0369a1; font-weight: bold; padding: 2px 6px; border-radius: 4px; font-size: 9px; }
          .tdc-tag { background: #ffedd5; color: #9a3412; font-weight: bold; padding: 2px 6px; border-radius: 4px; font-size: 9px; display: inline-block; margin-top: 3px; }
          .sobrante-tag { background: #f3e8ff; color: #7e22ce; font-weight: bold; padding: 2px 6px; border-radius: 4px; font-size: 9px; display: inline-block; margin-top: 3px; }
          .faltante-tag { background: #fee2e2; color: #b91c1c; font-weight: bold; padding: 2px 6px; border-radius: 4px; font-size: 9px; display: inline-block; margin-top: 3px; }
          .envio-tag { background: #fff7ed; color: #c2410c; font-weight: bold; padding: 2px 6px; border-radius: 4px; font-size: 9px; display: inline-block; margin-top: 4px; border: 1px solid #ffedd5; }
          .credito-tag { background: #fce7f3; color: #be185d; font-weight: bold; padding: 2px 6px; border-radius: 4px; font-size: 9px; display: inline-block; margin-top: 4px; border: 1px solid #fbcfe8; }

          @media print { body { padding: 0; } .no-print { display: none; } }
        </style>
      </head>
      <body>
        <div class="no-print" style="margin-bottom: 20px; background: #fffbeb; color: #b45309; padding: 15px; border-radius: 8px; border: 1px solid #fde68a; font-weight: bold; text-align: center;">
           Elige "Guardar como PDF" (Save as PDF) en el menú de impresión que acaba de aparecer.
        </div>

        <div class="header">
          <div>
            <h1>Reporte de Ventas y Abonos</h1>
            <p style="color: #64748b; margin-top: 5px; margin-bottom: 0; font-size: 14px; font-weight: bold;">Periodo: ${periodoEtiqueta} (${pedidosFiltrados.length} órdenes)</p>
            ${esArchivoHistorico ? '<span class="archive-badge">Archivo Histórico Mensual (Consulta bajo demanda)</span>' : ''}
          </div>
          <img src="${brandLogo}" class="logo" alt="Bluher Logo"/>
        </div>

        <div class="dashboard-grid">
           <div class="card bg-dark card-shadow">
              <div class="kpi-title" style="color: #94a3b8;">Total General Bruto ($)</div>
              <div class="kpi-value">$${metricas.totalBrutoGeneralUsd.toFixed(2)}</div>
              ${(totalRecargoTdcUsd > 0 || totalSobrantesUsd > 0 || totalFaltantesUsd > 0) ? `<div style="font-size: 9px; margin-top: 5px; color: #cbd5e1; line-height: 1.4;">Incluye TDC +15%: +$${totalRecargoTdcUsd.toFixed(2)} | Sob: +$${totalSobrantesUsd.toFixed(2)} | Falt: -$${totalFaltantesUsd.toFixed(2)}</div>` : ''}
           </div>
           <div class="card bg-orange card-shadow">
              <div class="kpi-title" style="color: #fed7aa;">Recaudado Envíos/Delivery ($)</div>
              <div class="kpi-value">$${metricas.totalCobroEnviosUsd.toFixed(2)}</div>
              <div style="font-size: 10px; margin-top: 4px; opacity: 0.9;">Deliv: $${metricas.totalDeliveryCobroUsd.toFixed(2)} | Nac: $${metricas.totalEnviosNacionalesCobroUsd.toFixed(2)}</div>
           </div>
           <div class="card bg-emerald card-shadow">
              <div class="kpi-title" style="color: #a7f3d0;">Ventas Netas (Prod.) ($)</div>
              <div class="kpi-value">$${metricas.totalNetoProductosUsd.toFixed(2)}</div>
              <div style="font-size: 9px; margin-top: 4px; opacity: 0.9;">Solo mercancía (sin envíos, TDC ni dif.)</div>
           </div>
           <div class="card bg-blue-consign card-shadow">
              <div class="kpi-title" style="color: #bae6fd;">Ingresos Consignaciones ($)</div>
              <div class="kpi-value">$${totalIngresosConsignacionesUsd.toFixed(2)}</div>
              <div style="font-size: 10px; margin-top: 4px; opacity: 0.9;">Abonos recibidos en el periodo</div>
           </div>
        </div>

        <div class="dashboard-grid-3">
           <div class="card card-border flex-row">
              <div class="icon-box icon-orange">
                <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 18H3c-.6 0-1-.4-1-1V7c0-.6.4-1 1-1h10c.6 0 1 .4 1 1v11"/><path d="M14 9h4l4 4v5c0 .6-.4 1-1 1h-2"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/></svg>
              </div>
              <div>
                 <div class="kpi-title" style="color: #64748b; margin-bottom: 2px;">Ventas y Abonos en Envíos</div>
                 <div class="kpi-value" style="font-size: 20px; color: #0f172a;">$${metricas.ventasEnviosUsd.toFixed(2)}</div>
              </div>
           </div>
           <div class="card card-border flex-row">
              <div class="icon-box icon-blue">
                 <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>
              </div>
              <div>
                 <div class="kpi-title" style="color: #64748b; margin-bottom: 2px;">Ventas y Abonos Delivery</div>
                 <div class="kpi-value" style="font-size: 20px; color: #0f172a;">$${metricas.ventasDeliveryUsd.toFixed(2)}</div>
              </div>
           </div>
           <div class="card card-border flex-row">
              <div class="icon-box icon-indigo">
                 <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4"/><path d="M2 7h20"/><path d="M22 7v3a2 2 0 0 1-2 2v0a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 16 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 12 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 8 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 4 12v0a2 2 0 0 1-2-2V7"/></svg>
              </div>
              <div>
                 <div class="kpi-title" style="color: #64748b; margin-bottom: 2px;">Ventas y Abonos Tienda</div>
                 <div class="kpi-value" style="font-size: 20px; color: #0f172a;">$${metricas.ventasTiendaUsd.toFixed(2)}</div>
              </div>
           </div>
        </div>

        <div class="dashboard-grid-3">
           <div class="card bg-light-green card-shadow">
              <div class="kpi-title" style="color: #065f46;">Caja Física Dólares ($)</div>
              <div class="kpi-value">$${cajaFisicaUsd.toFixed(2)}</div>
              <div class="kpi-sub">Entró: $${metricas.totalEfectivoTienda.toFixed(2)}<br/>Salió (Vueltos): $${metricas.totalVueltosDados.toFixed(2)}</div>
           </div>
           <div class="card bg-light-cyan card-shadow">
              <div class="kpi-title" style="color: #115e59;">Caja Física Bolívares (Bs)</div>
              <div class="kpi-value">Bs. ${cajaFisicaBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
              <div class="kpi-sub">Todo en gaveta (Los vueltos se dan digital)</div>
           </div>
           <div class="card bg-light-indigo card-shadow">
              <div class="kpi-title" style="color: #3730a3;">Punto de Venta y TDC (Bs)</div>
              <div class="kpi-value">Bs. ${totalPuntosTDC.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
              <div class="kpi-sub">Punto normal: Bs. ${metricas.totalPuntoTiendaBs.toLocaleString('es-VE', { minimumFractionDigits: 2 })}<br/>Tarjeta (+15%): Bs. ${metricas.totalTarjetaCreditoBs.toLocaleString('es-VE', { minimumFractionDigits: 2 })}${totalRecargoTdcBs > 0 ? `<br/>Recargo 15% TDC: Bs. ${totalRecargoTdcBs.toLocaleString('es-VE', { minimumFractionDigits: 2 })} ($${totalRecargoTdcUsd.toFixed(2)})` : ''}<br/><strong style="color:#312e81;">Equivalente USD: $${metricas.totalPuntosTDCUsd.toFixed(2)}</strong></div>
           </div>
        </div>

        <div class="dashboard-grid">
           <div class="card bg-purple card-shadow">
              <div class="kpi-title" style="color: #e9d5ff;">Pagos ZELLE ($)</div>
              <div class="kpi-value">$${metricas.ventasZelle.toFixed(2)}</div>
           </div>
           <div class="card bg-amber card-shadow">
              <div class="kpi-title" style="color: #fef3c7;">Pagos BINANCE ($)</div>
              <div class="kpi-value">$${ventasBinance.toFixed(2)}</div>
           </div>
           <div class="card card-shadow" style="background: #eff6ff; color: #1e3a8a; border-bottom: 4px solid #bfdbfe;">
              <div class="kpi-title" style="color: #1e40af;">Transferencia / Pago Móvil</div>
              <div class="kpi-value">$${metricas.transfPagoMovilUsd.toFixed(2)}</div>
              <div class="kpi-sub" style="color: #1d4ed8;">Bs. ${metricas.transfPagoMovilBs.toLocaleString('es-VE', { minimumFractionDigits: 2 })}${metricas.totalVueltosBs > 0 ? `<br/>Neto tras vueltos: Bs. ${(metricas.transfPagoMovilBs - metricas.totalVueltosBs).toLocaleString('es-VE', { minimumFractionDigits: 2 })}` : ''}<br/>(Excluye Efectivo, Punto y TDC)</div>
           </div>
           <div class="card bg-light-slate card-shadow">
              <div class="kpi-title" style="color: #475569;">Ingresos en Bs Netos</div>
              <div class="kpi-value">Bs. ${ventasVesNeto.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
              <div class="kpi-sub" style="color: #64748b;">Bruto: Bs. ${metricas.ventasVES.toLocaleString('es-VE', { minimumFractionDigits: 2 })}<br/>Salió en Vueltos (PM): Bs. ${metricas.totalVueltosBs.toLocaleString('es-VE', { minimumFractionDigits: 2 })}</div>
           </div>
        </div>

        <div class="card bg-light-amber card-shadow" style="margin-bottom: 15px;">
           <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
              <div>
                 <div class="kpi-title" style="color: #92400e; margin-bottom: 4px;">Desglose de Recargos TDC (+15%) y Diferencias Sumadas al Total Bruto</div>
                 <div style="font-size: 11px; font-weight: 700; color: #78350f;">
                    Recargo TDC (+15%): <strong style="color:#c2410c;">+$${totalRecargoTdcUsd.toFixed(2)}</strong> (Bs. ${totalRecargoTdcBs.toLocaleString('es-VE', { minimumFractionDigits: 2 })}) &nbsp;|&nbsp;
                    Sobrantes: <strong style="color:#7e22ce;">+$${totalSobrantesUsd.toFixed(2)}</strong> &nbsp;|&nbsp;
                    Faltantes: <strong style="color:#b91c1c;">-$${totalFaltantesUsd.toFixed(2)}</strong>
                 </div>
              </div>
              <div style="text-align:right;">
                 <div style="font-size: 9px; text-transform:uppercase; font-weight:900; color:#92400e;">Ajuste Neto al Total</div>
                 <div style="font-size: 20px; font-weight:900; color:${ajusteNetoDiferenciasUsd >= 0 ? '#059669' : '#dc2626'};">${ajusteNetoDiferenciasUsd >= 0 ? '+' : '-'}$${Math.abs(ajusteNetoDiferenciasUsd).toFixed(2)}</div>
              </div>
           </div>
        </div>

        <h2>Rendimiento por Asesora</h2>
    `;

  ventasPorAsesora.forEach((asesora) => {
    html += `
         <div style="background: #f8fafc; padding: 15px; margin-top: 15px; border-radius: 8px; border-left: 4px solid #0ea5e9;">
            <h3 style="margin: 0 0 10px 0; font-size: 14px;">${asesora.nombre.toUpperCase()}</h3>
            <p style="margin: 0; font-size: 12px; font-weight: bold; color: #475569;">
               Zelle: <span style="color:#6b21a8;">$${asesora.totalZelle.toFixed(2)}</span> |
               Binance: <span style="color:#b45309;">$${(asesora.totalBinance || 0).toFixed(2)}</span> |
               Bolívares / Efectivo: <span style="color:#059669;">$${asesora.totalUsd.toFixed(2)} (Neto sin envíos: $${(asesora.totalUsd - asesora.enviosUsd).toFixed(2)})</span> |
               Bolívares: <span style="color:#059669;">Bs. ${asesora.totalVes.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (Neto sin envíos: Bs. ${(asesora.totalVes - asesora.enviosVes).toLocaleString('es-VE', { minimumFractionDigits: 2 })})</span>
            </p>
         </div>
         <table>
            <thead><tr><th style="width:25%;">Cliente Atendido</th><th style="width:18%;">Teléfono</th><th style="width:20%;">Origen / Abono</th><th style="width:15%; text-align:right;">Monto Bs</th><th style="width:22%; text-align:right;">Monto USD / Método</th></tr></thead>
            <tbody>
       `;
    asesora.clientes.forEach((c) => {
      const isZelle = !c.esHibrido && (c.metodoPagoCodigo === 'ZELLE' || (!c.metodoPagoCodigo && c.moneda === 'ZELLE'));
      const isBinance = !c.esHibrido && (c.metodoPagoCodigo === 'BINANCE' || (!c.metodoPagoCodigo && c.moneda === 'BINANCE'));
      const showDashBs = (isZelle || isBinance) && c.montoVes <= 0;
      const badgeMetodoHtml = c.esHibrido
        ? '<span class="hibrido-tag">HÍBRIDO</span>'
        : isZelle
          ? '<span class="zelle-tag">ZELLE</span>'
          : isBinance
            ? '<span class="binance-tag">BINANCE</span>'
            : c.metodoPagoLabel
              ? `<span class="metodo-tag">${c.metodoPagoLabel.toUpperCase()}</span>`
              : '';
      html += `<tr>
             <td><strong>${c.nombre}</strong>${c.etiquetasPago?.length ? `<br><span style="font-size:9px; color:#0f766e;">${c.etiquetasPago.join(' · ')}</span>` : ''}</td>
             <td>${c.telefono}</td>
             <td><span style="background: #eef2ff; padding: 2px 6px; border-radius: 4px; font-size: 9px; font-weight: bold; color: #4338ca;">${c.origen}</span></td>
             <td style="text-align:right; color:#059669;">${showDashBs ? '-' : c.montoVes.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
             <td style="text-align:right; font-weight:bold;">
                $${c.montoUsd.toFixed(2)}
                ${badgeMetodoHtml}
                ${c.recargoTdcUsd > 0 ? `<br><span class="tdc-tag">TDC +15%: +$${c.recargoTdcUsd.toFixed(2)}</span>` : ''}
                ${c.sobranteUsd > 0 ? `<br><span class="sobrante-tag">+ Sobrante: $${c.sobranteUsd.toFixed(2)}</span>` : ''}
                ${c.faltanteUsd > 0 ? `<br><span class="faltante-tag">- Faltante: $${c.faltanteUsd.toFixed(2)}</span>` : ''}
                ${c.costoEnvio > 0 ? `<br><span class="envio-tag">Incluye Envío: $${c.costoEnvio.toFixed(2)}</span>` : ''}
                ${c.creditoRegalo > 0 ? `<br><span class="credito-tag">Crédito/Regalo: -$${c.creditoRegalo.toFixed(2)}</span>` : ''}
             </td>
          </tr>`;
    });
    html += `</tbody></table>`;
  });

  html += `
        <h2 style="margin-top: 50px;">Resumen de Productos Vendidos</h2>
        <div style="font-size: 10px; color: #64748b; margin-top: -5px; margin-bottom: 10px;">
            * El "Valor Real ($)" refleja lo que realmente ingresó por ese producto luego de aplicar descuentos si los hubo (Los obsequios reflejan $0.00).
        </div>
        <table>
          <thead>
            <tr>
              <th style="width: 46%;">Producto y Presentación</th>
              <th style="width: 17%; text-align:center;">U. Envíos</th>
              <th style="width: 17%; text-align:center;">U. Recepción</th>
              <th style="width: 20%; text-align:right;">Valor Real ($)</th>
            </tr>
          </thead>
          <tbody>
    `;

  if (listaProductosPDF.length === 0) {
    html += `<tr><td colspan="4" style="text-align:center; padding: 30px; font-style: italic; color: #94a3b8;">No hay productos vendidos en este periodo.</td></tr>`;
  } else {
    listaProductosPDF.forEach((prod) => {
      html += `<tr>
           <td><strong>${prod.nombre}</strong></td>
           <td style="text-align:center; font-weight:bold; color:#ea580c;">${prod.unidadesEnvios}</td>
           <td style="text-align:center; font-weight:bold; color:#3b82f6;">${prod.unidadesRecepcion}</td>
           <td style="text-align:right; font-weight:bold; ${prod.valorRealUsd === 0 ? 'color:#94a3b8;' : 'color:#059669;'}">$${prod.valorRealUsd.toFixed(2)}</td>
         </tr>`;
    });
  }
  html += `</tbody></table>`;

  const macroTablaPedidos = (tituloSeccion, listadoPedidos) => {
    let tablaHtml = `<h2 style="margin-top: 50px;">${tituloSeccion} (${listadoPedidos.length})</h2><table>
          <thead>
            <tr>
              <th style="width: 20%;">Cliente / Asesora</th>
              <th style="width: 15%;">Ref. / Origen</th>
              <th style="width: 45%;">Productos Facturados / Abono</th>
              <th style="text-align:right; width: 10%;">Bs</th>
              <th style="text-align:right; width: 10%;">USD</th>
            </tr>
          </thead>
          <tbody>`;

    if (listadoPedidos.length === 0) {
      tablaHtml += `<tr><td colspan="5" style="text-align:center; padding: 20px; font-style: italic; color: #94a3b8;">No se registraron órdenes en esta sección.</td></tr>`;
    } else {
      listadoPedidos.forEach((p) => {
        const prodsFormat = p.esAbono
          ? '<span style="color:#059669; font-weight:bold;">💸 ABONO A CONSIGNACIÓN (PAGO SIN PRODUCTOS)</span>'
          : typeof p.productos === 'string'
            ? p.productos.replace(/\n/g, '<br>')
            : JSON.stringify(p.productos);
        const pago = analizarPagoPedido(p);
        const isZelle = pago.moneda === 'ZELLE' && !pago.esHibrido;
        const isBinance = pago.moneda === 'BINANCE' && !pago.esHibrido;
        const etiquetas = pago.esHibrido || tieneDesglosePagos(p) ? getEtiquetasPagoPedido(pago) : [];
        const costoEnvio = parseFloat(p.costoEnvio) || 0;
        const creditoPdf = parseFloat(p.montoCreditoRegaloUsd) || 0;
        const tieneAjuste = Math.abs(pago.totalRecaudadoUsd - pago.montoPedidoUsd) >= 0.01;

        tablaHtml += `<tr>
               <td><strong>${p.clienteNombre}</strong><br><span style="color:#64748b; font-size:10px;">${p.esAbono ? p.fechaValidacion || p.fechaDespacho : p.fechaDespacho}</span><br><span style="font-size:10px; font-weight:bold;">Asesora: ${p.asesora}</span></td>
               <td><span style="background: #f1f5f9; padding: 4px 6px; border-radius: 4px; font-family: monospace;">${p.referencia || 'N/A'}</span><br><span style="font-size:9px; font-weight:bold; color:#4338ca; display:block; margin-top:4px;">${p.esAbono ? 'ABONO DEUDA' : p.origenPedido || 'Sin Origen'}</span>${etiquetas.length ? `<span style="font-size:8.5px; color:#0f766e; display:block; margin-top:3px; line-height:1.3;">${etiquetas.join('<br>')}</span>` : ''}</td>
               <td class="products-list">${prodsFormat}</td>
               <td style="text-align:right; font-weight:bold; color:#059669;">${pago.ventasVesNeto === 0 && (isZelle || isBinance) ? '-' : pago.ventasVesNeto.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
               <td style="text-align:right; font-weight:900; font-size:13px;">
                  $${pago.totalRecaudadoUsd.toFixed(2)}
                  ${pago.esHibrido ? '<br><span class="hibrido-tag">HÍBRIDO</span>' : isZelle ? '<br><span class="zelle-tag">ZELLE</span>' : isBinance ? '<br><span class="binance-tag">BINANCE</span>' : ''}
                  ${tieneAjuste ? `<br><span style="font-size:9px; color:#64748b; font-weight:700;">Pedido: $${pago.montoPedidoUsd.toFixed(2)}</span>` : ''}
                  ${pago.recargoTdcUsd > 0 ? `<br><span class="tdc-tag">TDC +15%: +$${round2(pago.recargoTdcUsd).toFixed(2)}</span>` : ''}
                  ${pago.sobranteUsd > 0 ? `<br><span class="sobrante-tag">+ Sobrante: $${round2(pago.sobranteUsd).toFixed(2)}</span>` : ''}
                  ${pago.faltanteUsd > 0 ? `<br><span class="faltante-tag">- Faltante: $${round2(pago.faltanteUsd).toFixed(2)}</span>` : ''}
                  ${costoEnvio > 0 ? `<br><span class="envio-tag">Costo: $${costoEnvio.toFixed(2)}</span>` : ''}
                  ${creditoPdf > 0 ? `<br><span class="credito-tag">Crédito/Regalo: -$${creditoPdf.toFixed(2)}</span>` : ''}
               </td>
             </tr>`;
      });
    }
    tablaHtml += `</tbody></table>`;
    return tablaHtml;
  };

  html += macroTablaPedidos('Envíos Nacionales', pedidosEnviosNacionales);
  html += macroTablaPedidos('Entregas en Tienda', pedidosEntregasTienda);
  html += macroTablaPedidos('Delivery', pedidosDelivery);

  if (!esArchivoHistorico && consignacionesPendientes.length > 0) {
    html += `
        <h2 style="margin-top: 50px; color: #b45309; border-left-color: #f59e0b;">Cuentas por Cobrar (Consignaciones Activas)</h2>
        <div style="font-size: 10px; color: #64748b; margin-top: -5px; margin-bottom: 10px;">
            * Deuda activa de pedidos entregados a clientes o distribuidores. (Se descuentan los abonos automáticamente)
        </div>
        <table>
          <thead>
            <tr>
              <th style="width: 30%;">Cliente / Teléfono</th>
              <th style="width: 25%;">Asesora / Fecha Inicial</th>
              <th style="width: 20%; text-align:right;">Total Facturado</th>
              <th style="width: 25%; text-align:right;">Saldo Pendiente (USD)</th>
            </tr>
          </thead>
          <tbody>
       `;
    consignacionesPendientes.forEach((p) => {
      html += `<tr>
            <td><strong>${p.clienteNombre}</strong><br><span style="color:#64748b; font-size:10px;">${p.clienteTelefono}</span></td>
            <td>${p.asesora}<br><span style="color:#64748b; font-size:10px;">${p.fechaDespacho}</span></td>
            <td style="text-align:right; font-weight:bold;">$${(parseFloat(p.totalOrdenOriginalUsd) || parseFloat(p.montoUsd) || 0).toFixed(2)}</td>
            <td style="text-align:right; font-weight:900; color:#ea580c; font-size:13px;">$${parseFloat(p.saldoPendiente).toFixed(2)}</td>
          </tr>`;
    });
    html += `</tbody></table>`;
  }

  html += `
      <div style="margin-top: 50px; border-top: 1px dashed #cbd5e1; padding-top: 20px; color: #94a3b8; font-size: 11px; text-align: center;">
         Documento generado automáticamente por el Sistema de Gestión Bluher Sys el ${new Date().toLocaleString('es-VE')}
      </div>
    </body></html>`;

  return html;
}
