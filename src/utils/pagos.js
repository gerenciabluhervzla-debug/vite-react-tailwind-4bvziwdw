export const TDC_RECARGO_RATE = 0.15;
export const TDC_FACTOR = 1 + TDC_RECARGO_RATE; // 1.15
const TOLERANCIA_USD = 0.01;

export const METODOS_PAGO_UNICOS = [
  { codigo: 'PAGO_MOVIL', label: 'Pago Móvil / Transf.', moneda: 'VES', corto: 'Pago Móvil / Transf.' },
  { codigo: 'PUNTO_VENTA', label: 'Punto de Venta', moneda: 'VES', corto: 'Punto de Venta' },
  { codigo: 'EFECTIVO_USD', label: 'Divisas en Efectivo', moneda: 'USD', corto: 'Divisas Efectivo ($)' },
  { codigo: 'EFECTIVO_BS', label: 'Efectivo Bs', moneda: 'VES', corto: 'Efectivo (Bs)' },
  { codigo: 'ZELLE', label: 'Zelle', moneda: 'USD', corto: 'Zelle ($)' },
  { codigo: 'BINANCE', label: 'Binance (USDT)', moneda: 'USD', corto: 'Binance (USDT)' },
  { codigo: 'TDC', label: 'Tarjeta de Crédito (+15%)', moneda: 'VES', corto: 'TDC (+15% Bs)' }
];

/**
 * Detecta el método de pago real utilizado a partir de los montos por canal.
 * Solo marca `esHibrido: true` cuando existen 2 o más canales activos con monto > 0.
 */
export function detectarMetodoPagoResumen(pago = {}) {
  const activos = [];
  if (parseNumero(pago.zelleUsd) > 0) activos.push({ codigo: 'ZELLE', label: 'Zelle' });
  if (parseNumero(pago.binanceUsd) > 0) activos.push({ codigo: 'BINANCE', label: 'Binance (USDT)' });
  if (parseNumero(pago.efectivoUsd) > 0) activos.push({ codigo: 'EFECTIVO_USD', label: 'Divisas en Efectivo' });
  if (parseNumero(pago.pagoMovilBs) > 0) activos.push({ codigo: 'PAGO_MOVIL', label: 'Pago Móvil / Transf.' });
  if (parseNumero(pago.puntoVentaBs) > 0) activos.push({ codigo: 'PUNTO_VENTA', label: 'Punto de Venta' });
  if (parseNumero(pago.tarjetaCreditoBs) > 0) activos.push({ codigo: 'TDC', label: 'Tarjeta de Crédito (+15%)' });
  if (parseNumero(pago.efectivoBs) > 0) activos.push({ codigo: 'EFECTIVO_BS', label: 'Efectivo Bs' });

  if (activos.length > 1) {
    return {
      esHibrido: true,
      canalesActivos: activos.length,
      metodoPagoCodigo: 'HIBRIDO',
      metodoPagoLabel: 'Pago Híbrido'
    };
  }
  if (activos.length === 1) {
    return {
      esHibrido: false,
      canalesActivos: 1,
      metodoPagoCodigo: activos[0].codigo,
      metodoPagoLabel: activos[0].label
    };
  }

  const mon = String(pago.moneda || '').toUpperCase();
  if (mon === 'ZELLE') {
    return { esHibrido: false, canalesActivos: 0, metodoPagoCodigo: 'ZELLE', metodoPagoLabel: 'Zelle' };
  }
  if (mon === 'BINANCE') {
    return { esHibrido: false, canalesActivos: 0, metodoPagoCodigo: 'BINANCE', metodoPagoLabel: 'Binance (USDT)' };
  }
  return { esHibrido: false, canalesActivos: 0, metodoPagoCodigo: 'PAGO_MOVIL', metodoPagoLabel: 'Pago Móvil / Transf.' };
}

/**
 * Construye el desglose financiero exacto cuando el validador elige un único método de pago
 * (con soporte de pago exacto, sobrante o faltante, y recargo automático +15% para TDC).
 */
export function construirPagoUnico({
  metodo = 'PAGO_MOVIL',
  montoPedidoUsd = 0,
  tasa = 0,
  tipoDiferencia = 'ninguno',
  montoDiferencia = 0,
  monedaDiferencia = 'USD'
} = {}) {
  const pedidoUsd = Math.max(0, parseNumero(montoPedidoUsd));
  const tasaVal = Math.max(0, parseNumero(tasa));
  const montoDif = Math.max(0, parseNumero(montoDiferencia));
  const signo = tipoDiferencia === 'sobrante' ? 1 : tipoDiferencia === 'faltante' ? -1 : 0;

  let difUsd = 0;
  let difBs = 0;
  if (signo !== 0 && montoDif > 0) {
    if (monedaDiferencia === 'VES') {
      difBs = round2(montoDif);
      difUsd = tasaVal > 0 ? montoDif / tasaVal : 0;
    } else {
      difUsd = montoDif;
      difBs = tasaVal > 0 ? round2(montoDif * tasaVal) : 0;
    }
  }

  const canales = {
    zelleUsd: 0,
    binanceUsd: 0,
    efectivoUsd: 0,
    pagoMovilBs: 0,
    puntoVentaBs: 0,
    tarjetaCreditoBs: 0,
    efectivoBs: 0,
    vueltoUsd: 0,
    vueltoBs: 0
  };

  const esMetodoUsd = ['ZELLE', 'BINANCE', 'EFECTIVO_USD'].includes(metodo);

  if (esMetodoUsd && tipoDiferencia === 'sobrante' && monedaDiferencia === 'VES' && difBs > 0) {
    // Pago base en divisa + sobrante pagado en Bolívares (Pago Móvil)
    if (metodo === 'ZELLE') canales.zelleUsd = round2(pedidoUsd);
    else if (metodo === 'BINANCE') canales.binanceUsd = round2(pedidoUsd);
    else canales.efectivoUsd = round2(pedidoUsd);
    canales.pagoMovilBs = difBs;
  } else if (esMetodoUsd) {
    const totalUsd = Math.max(0, round2(pedidoUsd + signo * difUsd));
    if (metodo === 'ZELLE') canales.zelleUsd = totalUsd;
    else if (metodo === 'BINANCE') canales.binanceUsd = totalUsd;
    else canales.efectivoUsd = totalUsd;
  } else {
    const baseBsExact =
      tasaVal > 0
        ? Math.max(0, pedidoUsd * tasaVal + (monedaDiferencia === 'VES' ? signo * difBs : signo * difUsd * tasaVal))
        : 0;
    if (metodo === 'PUNTO_VENTA') canales.puntoVentaBs = round2(baseBsExact);
    else if (metodo === 'EFECTIVO_BS') canales.efectivoBs = round2(baseBsExact);
    else if (metodo === 'TDC') canales.tarjetaCreditoBs = round2(baseBsExact * TDC_FACTOR);
    else canales.pagoMovilBs = round2(baseBsExact);
  }

  const resumen = calcularResumenHibrido({
    montoPedidoUsd: pedidoUsd,
    tasa: tasaVal,
    ...canales
  });

  const infoMetodo = detectarMetodoPagoResumen({
    ...resumen,
    moneda: esMetodoUsd ? metodo : 'VES'
  });

  return {
    resumen,
    ...infoMetodo
  };
}

export function round2(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function parseNumero(val) {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const parsed = parseFloat(String(val).replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : 0;
}

export function getTasaPedido(p, tasaRespaldo = 0) {
  const directa = parseNumero(
    p?.tasaValidacion || p?.tasaAplicada || p?.tasa || p?.tasaCambio || 0
  );
  if (directa > 0) return directa;

  const mUsd = parseNumero(p?.montoUsd);
  const mVes = parseNumero(p?.montoVes);
  if (mUsd > 0 && mVes > 0) return mVes / mUsd;

  const resp = parseNumero(tasaRespaldo);
  return resp > 0 ? resp : 0;
}

/**
 * Extrae base y recargo (+15%) de un monto total cobrado por Tarjeta de Crédito (Bs).
 * El monto ingresado ya incluye el 15% adicional (totalBs = baseBs * 1.15).
 */
export function calcularDesgloseTdc(tdcBs, tasa = 0) {
  const totalBs = Math.max(0, parseNumero(tdcBs));
  const baseBsExact = totalBs / TDC_FACTOR;
  const recargoBsExact = totalBs - baseBsExact;
  const tasaVal = parseNumero(tasa);

  const totalUsdExact = tasaVal > 0 ? totalBs / tasaVal : 0;
  const baseUsdExact = tasaVal > 0 ? baseBsExact / tasaVal : 0;
  const recargoUsdExact = tasaVal > 0 ? recargoBsExact / tasaVal : 0;

  return {
    totalBs: round2(totalBs),
    baseBs: round2(baseBsExact),
    recargoBs: round2(recargoBsExact),
    totalUsd: round2(totalUsdExact),
    baseUsd: round2(baseUsdExact),
    recargoUsd: round2(recargoUsdExact),
    baseBsExact,
    recargoBsExact,
    totalUsdExact,
    baseUsdExact,
    recargoUsdExact
  };
}

/**
 * Calcula en vivo el resumen financiero de un pago con desglose detallado / híbrido.
 */
export function calcularResumenHibrido({
  montoPedidoUsd = 0,
  tasa = 0,
  zelleUsd = 0,
  binanceUsd = 0,
  efectivoUsd = 0,
  vueltoUsd = 0,
  pagoMovilBs = 0,
  puntoVentaBs = 0,
  tarjetaCreditoBs = 0,
  efectivoBs = 0,
  vueltoBs = 0
} = {}) {
  const pedidoUsd = Math.max(0, parseNumero(montoPedidoUsd));
  const tasaVal = Math.max(0, parseNumero(tasa));

  const zelle = Math.max(0, parseNumero(zelleUsd));
  const binance = Math.max(0, parseNumero(binanceUsd));
  const efeUsd = Math.max(0, parseNumero(efectivoUsd));
  const vtoUsd = Math.max(0, parseNumero(vueltoUsd));

  const pmBs = Math.max(0, parseNumero(pagoMovilBs));
  const ptoBs = Math.max(0, parseNumero(puntoVentaBs));
  const tdcBs = Math.max(0, parseNumero(tarjetaCreditoBs));
  const efeBs = Math.max(0, parseNumero(efectivoBs));
  const vtoBs = Math.max(0, parseNumero(vueltoBs));

  const tdc = calcularDesgloseTdc(tdcBs, tasaVal);

  const totalUsdDirectoNeto = zelle + binance + efeUsd - vtoUsd;
  const totalBsBruto = pmBs + ptoBs + tdcBs + efeBs;
  const totalBsNeto = totalBsBruto - vtoBs;
  const totalBsBaseNeto = pmBs + ptoBs + tdc.baseBsExact + efeBs - vtoBs;

  const pagoMovilUsdExact = tasaVal > 0 ? pmBs / tasaVal : 0;
  const efectivoBsUsdExact = tasaVal > 0 ? efeBs / tasaVal : 0;
  const puntoVentaUsdExact = tasaVal > 0 ? ptoBs / tasaVal : 0;
  const puntosTdcUsdExact = tasaVal > 0 ? (ptoBs + tdcBs) / tasaVal : 0;
  const vueltoBsUsdExact = tasaVal > 0 ? vtoBs / tasaVal : 0;

  const basePagadaUsdExact =
    totalUsdDirectoNeto + (tasaVal > 0 ? totalBsBaseNeto / tasaVal : 0);
  const totalRecaudadoUsdExact =
    totalUsdDirectoNeto + (tasaVal > 0 ? totalBsNeto / tasaVal : 0);

  const diffExact = basePagadaUsdExact - pedidoUsd;
  let sobranteUsd = 0;
  let faltanteUsd = 0;
  if (Math.abs(diffExact) >= TOLERANCIA_USD) {
    if (diffExact > 0) sobranteUsd = round2(diffExact);
    else faltanteUsd = round2(Math.abs(diffExact));
  }

  const faltantePorCubrirUsd = Math.max(0, pedidoUsd - basePagadaUsdExact);
  const faltantePorCubrirBs =
    tasaVal > 0 && faltantePorCubrirUsd >= TOLERANCIA_USD
      ? round2(faltantePorCubrirUsd * tasaVal)
      : 0;
  const faltanteConTdcBs =
    faltantePorCubrirBs > 0 ? round2(faltantePorCubrirBs * TDC_FACTOR) : 0;

  const hayAlgunPago =
    zelle > 0 ||
    binance > 0 ||
    efeUsd > 0 ||
    pmBs > 0 ||
    ptoBs > 0 ||
    tdcBs > 0 ||
    efeBs > 0;

  return {
    tasa: tasaVal,
    montoPedidoUsd: pedidoUsd,
    hayAlgunPago,

    zelleUsd: zelle,
    binanceUsd: binance,
    efectivoUsd: efeUsd,
    vueltoUsd: vtoUsd,
    efectivoUsdNeto: efeUsd - vtoUsd,

    pagoMovilBs: pmBs,
    pagoMovilUsd: pagoMovilUsdExact,
    puntoVentaBs: ptoBs,
    puntoVentaUsd: puntoVentaUsdExact,
    tarjetaCreditoBs: tdcBs,
    tarjetaCreditoBaseBs: tdc.baseBsExact,
    tarjetaCreditoUsd: tdc.totalUsdExact,
    puntosTdcUsd: puntosTdcUsdExact,
    efectivoBs: efeBs,
    efectivoBsUsd: efectivoBsUsdExact,
    vueltoBs: vtoBs,
    vueltoBsUsd: vueltoBsUsdExact,

    recargoTdcBs: tdc.recargoBsExact,
    recargoTdcUsd: tdc.recargoUsdExact,

    ventasVesBruto: totalBsBruto,
    ventasVesNeto: totalBsNeto,

    basePagadaUsd: basePagadaUsdExact,
    totalRecaudadoUsd: totalRecaudadoUsdExact,

    sobranteUsd,
    faltanteUsd,
    faltantePorCubrirUsd: faltantePorCubrirUsd >= TOLERANCIA_USD ? round2(faltantePorCubrirUsd) : 0,
    faltantePorCubrirBs,
    faltanteConTdcBs
  };
}

/**
 * Determina si un pedido ya tiene desglose explícito o campos de pago presencial/híbrido.
 */
export function tieneDesglosePagos(p) {
  if (!p) return false;
  if (p.pagoHibrido || p.pagoDesglosado) return true;
  return (
    parseNumero(p.montoZelleUsd) > 0 ||
    parseNumero(p.montoBinanceUsd) > 0 ||
    parseNumero(p.montoPagoMovilBs) > 0 ||
    parseNumero(p.montoPuntoVentaBs) > 0 ||
    parseNumero(p.montoTarjetaCreditoBs) > 0 ||
    parseNumero(p.montoEfectivoUsd) > 0 ||
    parseNumero(p.montoEfectivoBs) > 0 ||
    parseNumero(p.vueltoUsd) > 0 ||
    parseNumero(p.vueltoBs) > 0
  );
}

/**
 * Fuente única de verdad financiera para cualquier pedido (nuevo híbrido, simple o histórico).
 * Garantiza cuadre exacto entre Total General Bruto, canales de pago/caja, TDC +15% y diferencias.
 */
export function analizarPagoPedido(p, tasaRespaldo = 0) {
  const montoPedidoUsd = Math.max(0, parseNumero(p?.montoUsd));
  const tasa = getTasaPedido(p, tasaRespaldo);
  const moneda = String(p?.moneda || 'USD').toUpperCase();

  if (!p || p.esRegalo) {
    return {
      esHibrido: false,
      canalesActivos: 0,
      metodoPagoCodigo: p?.esRegalo ? 'REGALO' : 'NINGUNO',
      metodoPagoLabel: p?.esRegalo ? 'Regalo VIP' : '',
      moneda,
      tasa,
      montoPedidoUsd: 0,
      zelleUsd: 0,
      binanceUsd: 0,
      efectivoUsd: 0,
      vueltoUsd: 0,
      efectivoUsdNeto: 0,
      pagoMovilBs: 0,
      pagoMovilUsd: 0,
      puntoVentaBs: 0,
      tarjetaCreditoBs: 0,
      puntosTdcUsd: 0,
      efectivoBs: 0,
      efectivoBsUsd: 0,
      vueltoBs: 0,
      vueltoBsUsd: 0,
      recargoTdcBs: 0,
      recargoTdcUsd: 0,
      ventasVesBruto: 0,
      ventasVesNeto: 0,
      sobranteUsd: 0,
      faltanteUsd: 0,
      basePagadaUsd: 0,
      totalRecaudadoUsd: 0
    };
  }

  // 1) Pedidos validados con desglose explícito por canal (único o híbrido)
  if (p.pagoHibrido || p.pagoDesglosado) {
    const res = calcularResumenHibrido({
      montoPedidoUsd,
      tasa,
      zelleUsd: p.montoZelleUsd,
      binanceUsd: p.montoBinanceUsd,
      efectivoUsd: p.montoEfectivoUsd,
      vueltoUsd: p.vueltoUsd,
      pagoMovilBs: p.montoPagoMovilBs,
      puntoVentaBs: p.montoPuntoVentaBs,
      tarjetaCreditoBs: p.montoTarjetaCreditoBs,
      efectivoBs: p.montoEfectivoBs,
      vueltoBs: p.vueltoBs
    });

    const infoMetodo = detectarMetodoPagoResumen({ ...res, moneda });

    return {
      ...res,
      moneda,
      ...infoMetodo
    };
  }

  // 2) Pedidos simples o históricos (sin flag pagoHibrido)
  const efeUsd = Math.max(0, parseNumero(p.montoEfectivoUsd));
  const efeBs = Math.max(0, parseNumero(p.montoEfectivoBs));
  const ptoBs = Math.max(0, parseNumero(p.montoPuntoVentaBs));
  const tdcBs = Math.max(0, parseNumero(p.montoTarjetaCreditoBs));
  const vtoUsd = Math.max(0, parseNumero(p.vueltoUsd));
  const vtoBs = Math.max(0, parseNumero(p.vueltoBs));

  const sobranteGuardado = Math.max(0, parseNumero(p.sobranteUsd));
  const faltanteGuardado = Math.max(0, parseNumero(p.faltanteUsd));
  const ajusteUsd = sobranteGuardado - faltanteGuardado;

  const tienePresencial =
    efeUsd > 0 ||
    efeBs > 0 ||
    ptoBs > 0 ||
    tdcBs > 0 ||
    vtoUsd > 0 ||
    vtoBs > 0;

  // 2A) Pago simple (1 método, sin desglose presencial)
  if (!tienePresencial) {
    let zelleUsd = 0;
    let binanceUsd = 0;
    let pagoMovilBs = 0;
    let pagoMovilUsd = 0;

    const totalRecaudadoUsd = Math.max(0, montoPedidoUsd + ajusteUsd);

    if (moneda === 'ZELLE') {
      if (p.monedaDiferencia === 'VES' && sobranteGuardado > 0) {
        zelleUsd = montoPedidoUsd;
        pagoMovilUsd = sobranteGuardado;
        pagoMovilBs =
          parseNumero(p.sobranteBs) > 0
            ? parseNumero(p.sobranteBs)
            : tasa > 0
              ? sobranteGuardado * tasa
              : 0;
      } else {
        zelleUsd = totalRecaudadoUsd;
      }
    } else if (moneda === 'BINANCE') {
      if (p.monedaDiferencia === 'VES' && sobranteGuardado > 0) {
        binanceUsd = montoPedidoUsd;
        pagoMovilUsd = sobranteGuardado;
        pagoMovilBs =
          parseNumero(p.sobranteBs) > 0
            ? parseNumero(p.sobranteBs)
            : tasa > 0
              ? sobranteGuardado * tasa
              : 0;
      } else {
        binanceUsd = totalRecaudadoUsd;
      }
    } else {
      const baseVes =
        parseNumero(p.montoVes) > 0
          ? parseNumero(p.montoVes)
          : tasa > 0
            ? montoPedidoUsd * tasa
            : 0;
      let ajusteBs = 0;
      if (sobranteGuardado > 0 && parseNumero(p.sobranteBs) > 0) {
        ajusteBs = parseNumero(p.sobranteBs);
      } else if (faltanteGuardado > 0 && parseNumero(p.faltanteBs) > 0) {
        ajusteBs = -parseNumero(p.faltanteBs);
      } else if (tasa > 0) {
        ajusteBs = ajusteUsd * tasa;
      }
      pagoMovilBs = Math.max(0, baseVes + ajusteBs);
      pagoMovilUsd = totalRecaudadoUsd;
    }

    const infoMetodoSimple = detectarMetodoPagoResumen({
      zelleUsd,
      binanceUsd,
      pagoMovilBs,
      moneda
    });

    return {
      ...infoMetodoSimple,
      moneda,
      tasa,
      montoPedidoUsd,
      zelleUsd,
      binanceUsd,
      efectivoUsd: 0,
      vueltoUsd: 0,
      efectivoUsdNeto: 0,
      pagoMovilBs,
      pagoMovilUsd,
      puntoVentaBs: 0,
      tarjetaCreditoBs: 0,
      puntosTdcUsd: 0,
      efectivoBs: 0,
      efectivoBsUsd: 0,
      vueltoBs: 0,
      vueltoBsUsd: 0,
      recargoTdcBs: 0,
      recargoTdcUsd: 0,
      ventasVesBruto: pagoMovilBs,
      ventasVesNeto: pagoMovilBs,
      sobranteUsd: sobranteGuardado,
      faltanteUsd: faltanteGuardado,
      basePagadaUsd: totalRecaudadoUsd,
      totalRecaudadoUsd
    };
  }

  // 2B) Pedido histórico con campos presenciales (Punto, TDC, Efectivo, Vueltos)
  const tdc = calcularDesgloseTdc(tdcBs, tasa);
  const baseObjetivoUsd = Math.max(0, montoPedidoUsd + ajusteUsd);
  const cubiertoExplicitoBaseUsd =
    efeUsd -
    vtoUsd +
    (tasa > 0 ? (efeBs + ptoBs + tdc.baseBsExact - vtoBs) / tasa : 0);

  const restoBaseUsd = Math.max(0, baseObjetivoUsd - cubiertoExplicitoBaseUsd);

  let zelleUsd = 0;
  let binanceUsd = 0;
  let pagoMovilUsd = 0;
  let pagoMovilBs = 0;

  if (restoBaseUsd >= TOLERANCIA_USD) {
    if (moneda === 'ZELLE') {
      zelleUsd = restoBaseUsd;
    } else if (moneda === 'BINANCE') {
      binanceUsd = restoBaseUsd;
    } else {
      pagoMovilUsd = restoBaseUsd;
      pagoMovilBs = tasa > 0 ? restoBaseUsd * tasa : 0;
    }
  }

  const efectivoBsUsd = tasa > 0 ? efeBs / tasa : 0;
  const puntosTdcUsd = tasa > 0 ? (ptoBs + tdcBs) / tasa : 0;
  const vueltoBsUsd = tasa > 0 ? vtoBs / tasa : 0;
  const ventasVesBruto = pagoMovilBs + efeBs + ptoBs + tdcBs;
  const ventasVesNeto = ventasVesBruto - vtoBs;

  const basePagadaUsd =
    zelleUsd +
    binanceUsd +
    (efeUsd - vtoUsd) +
    (tasa > 0 ? (pagoMovilBs + efeBs + ptoBs + tdc.baseBsExact - vtoBs) / tasa : 0);

  const totalRecaudadoUsd =
    zelleUsd +
    binanceUsd +
    (efeUsd - vtoUsd) +
    efectivoBsUsd +
    puntosTdcUsd +
    pagoMovilUsd -
    vueltoBsUsd;

  // Si en un pedido histórico los montos presenciales superan la base sin haber marcado sobrante
  const excesoHistorico = basePagadaUsd - baseObjetivoUsd;
  const sobranteFinal =
    excesoHistorico >= TOLERANCIA_USD
      ? round2(sobranteGuardado + excesoHistorico)
      : sobranteGuardado;

  const infoMetodoHist = detectarMetodoPagoResumen({
    zelleUsd,
    binanceUsd,
    efectivoUsd: efeUsd,
    pagoMovilBs,
    puntoVentaBs: ptoBs,
    tarjetaCreditoBs: tdcBs,
    efectivoBs: efeBs,
    moneda
  });

  return {
    ...infoMetodoHist,
    moneda,
    tasa,
    montoPedidoUsd,
    zelleUsd,
    binanceUsd,
    efectivoUsd: efeUsd,
    vueltoUsd: vtoUsd,
    efectivoUsdNeto: efeUsd - vtoUsd,
    pagoMovilBs,
    pagoMovilUsd,
    puntoVentaBs: ptoBs,
    tarjetaCreditoBs: tdcBs,
    puntosTdcUsd,
    efectivoBs: efeBs,
    efectivoBsUsd,
    vueltoBs: vtoBs,
    vueltoBsUsd,
    recargoTdcBs: tdc.recargoBsExact,
    recargoTdcUsd: tdc.recargoUsdExact,
    ventasVesBruto,
    ventasVesNeto,
    sobranteUsd: sobranteFinal,
    faltanteUsd: faltanteGuardado,
    basePagadaUsd,
    totalRecaudadoUsd
  };
}

/**
 * Construye etiquetas cortas de resumen de los canales usados en un pedido.
 */
export function getEtiquetasPagoPedido(pago) {
  if (!pago) return [];
  const tags = [];
  if (pago.zelleUsd > 0) tags.push(`Zelle: $${round2(pago.zelleUsd).toFixed(2)}`);
  if (pago.binanceUsd > 0) tags.push(`Binance: $${round2(pago.binanceUsd).toFixed(2)}`);
  if (pago.efectivoUsd > 0) tags.push(`Efectivo $: $${round2(pago.efectivoUsd).toFixed(2)}`);
  if (pago.pagoMovilBs > 0) tags.push(`PM/Transf: Bs ${round2(pago.pagoMovilBs).toLocaleString('es-VE', { minimumFractionDigits: 2 })}`);
  if (pago.puntoVentaBs > 0) tags.push(`Punto: Bs ${round2(pago.puntoVentaBs).toLocaleString('es-VE', { minimumFractionDigits: 2 })}`);
  if (pago.tarjetaCreditoBs > 0) tags.push(`TDC (+15%): Bs ${round2(pago.tarjetaCreditoBs).toLocaleString('es-VE', { minimumFractionDigits: 2 })}`);
  if (pago.efectivoBs > 0) tags.push(`Efectivo Bs: Bs ${round2(pago.efectivoBs).toLocaleString('es-VE', { minimumFractionDigits: 2 })}`);
  if (pago.vueltoUsd > 0) tags.push(`Vuelto $: -$${round2(pago.vueltoUsd).toFixed(2)}`);
  if (pago.vueltoBs > 0) tags.push(`Vuelto Bs: -Bs ${round2(pago.vueltoBs).toLocaleString('es-VE', { minimumFractionDigits: 2 })}`);
  return tags;
}
