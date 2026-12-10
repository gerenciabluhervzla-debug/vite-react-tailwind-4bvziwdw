export const compressImage = (file, maxWidth, quality) => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target.result;
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;

        if (width > maxWidth) {
          height = (maxWidth / width) * height;
          width = maxWidth;
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        
        // CORRECCIÓN VITAL: Si es un JPG, forzamos el fondo blanco para evitar que las transparencias corrompan el archivo en Drive
        if (file.type !== 'image/png') {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, width, height);
        }
        
        ctx.drawImage(img, 0, 0, width, height);

        const mimeType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
        const dataUrl = canvas.toDataURL(mimeType, quality);
        resolve(dataUrl.split(',')[1]); // Retorna solo la data base64
      };
      img.onerror = reject;
    };
    reader.onerror = reject;
  });
};

// Función auxiliar para subir archivos que NO deben comprimirse (como PDF)
export const fileToBase64 = (file) => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = error => reject(error);
  });
};

/**
 * Devuelve la lista unificada y sin duplicados de fotos de productos de un pedido,
 * combinando el arreglo moderno `fotosProductos` y el campo clásico `linkFotoProductos`.
 */
export const obtenerFotosProductosPedido = (pedido, overrideLink = undefined) => {
  const lista = [];
  const agregar = (u) => {
    if (typeof u !== 'string') return;
    const limpia = u.trim();
    if (limpia && !lista.includes(limpia)) lista.push(limpia);
  };

  if (Array.isArray(pedido?.fotosProductos)) {
    pedido.fotosProductos.forEach(agregar);
  }
  if (overrideLink !== undefined) {
    agregar(overrideLink);
  } else {
    agregar(pedido?.linkFotoProductos);
  }

  return lista;
};

/**
 * Agrega una nueva foto a la lista (sin sobrescribir las anteriores) y devuelve
 * ambos campos listos para guardar en Firestore.
 */
export const agregarFotoProductoLista = (listaActual = [], nuevaUrl = '') => {
  const limpia = typeof nuevaUrl === 'string' ? nuevaUrl.trim() : '';
  const base = Array.isArray(listaActual) ? listaActual.filter((u) => typeof u === 'string' && u.trim()) : [];
  const fotosProductos = limpia && !base.includes(limpia) ? [...base, limpia] : [...base];
  return {
    fotosProductos,
    linkFotoProductos: fotosProductos[0] || ''
  };
};

/**
 * Elimina únicamente la foto en `indice` y promueve automáticamente la siguiente
 * como `linkFotoProductos` principal para mantener compatibilidad total.
 */
export const eliminarFotoProductoLista = (listaActual = [], indice = -1) => {
  const base = Array.isArray(listaActual) ? listaActual.filter((u) => typeof u === 'string' && u.trim()) : [];
  const fotosProductos = base.filter((_, idx) => idx !== indice);
  return {
    fotosProductos,
    linkFotoProductos: fotosProductos[0] || ''
  };
};