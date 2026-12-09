export const DEFAULT_MENSAJE_VALIDEZ = 'Esta cotización es válida por 24 horas.';
export const AGENCIAS_ENVIO = ['ZOOM', 'MRW', 'Tealca', 'Domesa'];

export function normalizeSearchText(str = '') {
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function roundTwo(num) {
  const val = Number(num);
  if (!Number.isFinite(val)) return 0;
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

function addThousandsDots(intStr) {
  return intStr.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/**
 * Formatea montos en Bolívares o Tasas al estilo venezolano:
 * punto para miles y coma para decimales, siempre con 2 decimales.
 * Ej: 937.35 -> "937,35" | 24371.1 -> "24.371,10"
 */
export function formatBs(num) {
  const rounded = roundTwo(num);
  const sign = rounded < 0 ? '-' : '';
  const abs = Math.abs(rounded);
  const [intPart, decPart] = abs.toFixed(2).split('.');
  return `${sign}${addThousandsDots(intPart)},${decPart}`;
}

/**
 * Formatea montos en Dólares para cotizaciones:
 * sin decimales si es número entero (ej: 26 -> "26"),
 * con coma y 2 decimales si tiene centavos (ej: 26.5 -> "26,50").
 */
export function formatUsd(num) {
  const rounded = roundTwo(num);
  const sign = rounded < 0 ? '-' : '';
  const abs = Math.abs(rounded);
  if (Math.abs(abs - Math.round(abs)) < 0.0001) {
    return `${sign}${addThousandsDots(String(Math.round(abs)))}`;
  }
  const [intPart, decPart] = abs.toFixed(2).split('.');
  return `${sign}${addThousandsDots(intPart)},${decPart}`;
}

/**
 * Calcula los totales de una cotización rápida.
 */
export function calcularCotizacion({
  items = [],
  tasa = 0,
  descuentoPorcentaje = 0,
  tipoEnvio = 'ninguno',
  costoEnvio = 0
}) {
  const lineas = items
    .filter((item) => (Number(item.cantidad) || 0) > 0)
    .map((item) => {
      const cantidad = Math.max(0, Math.floor(Number(item.cantidad) || 0));
      const precioUnitario = Math.max(0, roundTwo(Number(item.precioUnitario) || 0));
      const subtotalLinea = roundTwo(cantidad * precioUnitario);
      return {
        ...item,
        cantidad,
        precioUnitario,
        subtotalLinea
      };
    });

  const subtotalProductos = roundTwo(
    lineas.reduce((acc, item) => acc + item.subtotalLinea, 0)
  );

  const descPct = Math.max(0, Math.min(100, roundTwo(Number(descuentoPorcentaje) || 0)));
  const montoDescuento = roundTwo(subtotalProductos * (descPct / 100));
  const subtotalConDescuento = roundTwo(Math.max(0, subtotalProductos - montoDescuento));
  const envioActivo = tipoEnvio === 'delivery' || tipoEnvio === 'nacional';
  const envioNum = envioActivo ? Math.max(0, roundTwo(Number(costoEnvio) || 0)) : 0;
  const totalUsd = roundTwo(subtotalConDescuento + envioNum);

  const tasaNum = Math.max(0, roundTwo(Number(tasa) || 0));
  const totalBs = roundTwo(totalUsd * tasaNum);

  return {
    lineas,
    subtotalProductos,
    descuentoPorcentaje: descPct,
    montoDescuento,
    tipoEnvio: envioActivo ? tipoEnvio : 'ninguno',
    costoEnvio: envioNum,
    totalUsd,
    tasa: tasaNum,
    totalBs
  };
}

/**
 * Genera el texto plano con formato WhatsApp (*negritas* en montos en $ y total).
 * Ejemplo:
 * 1 x Cirugía Chocolate 1000ml *$26*
 * +3$ Delivery
 * *Total: $29*
 * 29 x 937,35 = 27.183,15 Bs
 *
 * Esta cotización es válida por 24 horas.
 */
export function generarTextoCotizacion({
  items = [],
  tasa = 0,
  descuentoPorcentaje = 0,
  tipoEnvio = 'ninguno',
  agenciaEnvio = '',
  costoEnvio = 0,
  mensajeValidez = DEFAULT_MENSAJE_VALIDEZ
}) {
  const calculo = calcularCotizacion({
    items,
    tasa,
    descuentoPorcentaje,
    tipoEnvio,
    costoEnvio
  });

  if (calculo.lineas.length === 0) return '';

  const filas = calculo.lineas.map((item) => {
    const nombreCompleto = item.presentacion
      ? `${item.nombre} ${item.presentacion}`.trim()
      : String(item.nombre || '').trim();
    return `${item.cantidad} x ${nombreCompleto} *$${formatUsd(item.subtotalLinea)}*`;
  });

  if (calculo.descuentoPorcentaje > 0 && calculo.montoDescuento > 0) {
    filas.push(
      `Descuento (${formatUsd(calculo.descuentoPorcentaje)}%): *-$${formatUsd(calculo.montoDescuento)}*`
    );
  }

  if (calculo.costoEnvio > 0) {
    if (calculo.tipoEnvio === 'delivery') {
      filas.push(`+${formatUsd(calculo.costoEnvio)}$ Delivery`);
    } else if (calculo.tipoEnvio === 'nacional') {
      const agenciaLimpia = String(agenciaEnvio || '').trim();
      filas.push(
        agenciaLimpia
          ? `+${formatUsd(calculo.costoEnvio)}$ Envío Pago ${agenciaLimpia}`
          : `+${formatUsd(calculo.costoEnvio)}$ Envío Pago`
      );
    }
  }

  filas.push(`*Total: $${formatUsd(calculo.totalUsd)}*`);

  if (calculo.tasa > 0) {
    filas.push(
      `${formatUsd(calculo.totalUsd)} x ${formatBs(calculo.tasa)} = ${formatBs(calculo.totalBs)} Bs`
    );
  }

  const notaLimpia = String(mensajeValidez || '').trim();
  if (notaLimpia) {
    filas.push('');
    filas.push(notaLimpia);
  }

  return filas.join('\n');
}
