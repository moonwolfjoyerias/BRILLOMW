// La persona que se identificó para ver una pantalla personal (Mi cuenta,
// Mis actividades) con la cuenta compartida de Staff. Lo que se guarde desde
// esa pantalla va a SU nombre, sin volver a preguntar ni aceptar a otra persona.
import { createContext } from 'react';
import type { Actor } from '../sesion/actor';

export const PersonaIdentificada = createContext<Actor | null>(null);
