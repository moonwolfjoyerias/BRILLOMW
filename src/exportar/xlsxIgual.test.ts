// Los Excel de siempre salen IDÉNTICOS después de agregar bordes, celdas
// combinadas, alto de renglón y ajustes de impresión (solo los usa la hoja
// por categoría). Huellas sacadas con el xlsx.ts de main antes del cambio.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { xlsx, type Hoja } from './xlsx';

const huella = (h: Hoja | Hoja[]) => createHash('sha256').update(xlsx(h)).digest('hex');

const simple: Hoja = { nombre: 'Productos', columnas: [{ titulo: 'Código', texto: true, ancho: 18 }, { titulo: 'Nombre' }, { titulo: 'Precio' }], filas: [['412345678901', 'Anillo Demo', { dinero: 520 }], ['CLAUDE2', 'Arete Demo & "comillas"', 300]] };
const conListas: Hoja = { nombre: 'Machote', columnas: [{ titulo: 'Material' }, { titulo: 'Categoría' }], listas: [{ columna: 0, valores: ['oro-laminado', 'acero'] }], renglonesLlenables: 50, filas: [] };
const reporte: Hoja = { nombre: 'Reporte', sinEncabezado: true, columnas: [{ titulo: '', ancho: 30 }, { titulo: '', ancho: 12 }], filas: [[{ titulo: 'Ventas de claude_prueba' }], ['Total', { dinero: 1234.5 }], ['Piezas', 7]] };
const conGrafica: Hoja = {
  nombre: 'Ventas', columnas: [{ titulo: 'Día' }, { titulo: 'Total' }], filas: [['Lun', { dinero: 100 }], ['Mar', { dinero: 250 }]],
  graficas: [{ tipo: 'columnas', titulo: 'Ventas por día', categorias: { columna: 0, desde: 2, hasta: 3 }, series: [{ nombre: { columna: 1, fila: 1 }, valores: { columna: 1, desde: 2, hasta: 3 } }], dinero: true, posicion: { columna: 3, fila: 1, columnas: 8, filas: 15 } }]
};

describe('los Excel de siempre no cambian', () => {
  it('mismas huellas que antes', () => {
    expect({
      simple: huella(simple), conListas: huella(conListas), reporte: huella(reporte), conGrafica: huella(conGrafica), libro: huella([simple, reporte, conGrafica])
    }).toMatchInlineSnapshot(`
      {
        "conGrafica": "9928cb47d491512d40ad754033a7ad0e83cef7829a8494a10cf0caa50dc0d541",
        "conListas": "1d7f6126d9e5233182a313d7c61c775df53380f075de253542353f52d6dc4a53",
        "libro": "bf0095625a2aebced34f58287bb79b20e27655a0e098a16c34935e5aa53d99f1",
        "reporte": "440f4b322b60e67e91a14105831c8e76185c840f86c98e45a9e8c5f0d3b0e3ad",
        "simple": "cdef8f7dfec0b28f57e734ddec4eb97993198190c5c2175996d813a280815162",
      }
    `);
  });
});
