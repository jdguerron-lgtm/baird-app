import type { Metadata } from 'next';
import Link from 'next/link';
import { EMPRESA } from '@/lib/constants/legal';

export const metadata: Metadata = {
  title: 'Eliminación de Datos Personales | Baird Service S.A.S',
  description:
    'Cómo solicitar la eliminación de tus datos personales de Baird Service S.A.S. (Ley 1581 de 2012): canales de contacto, plazos y qué información se borra.',
  alternates: { canonical: 'https://lineablanca.bairdservice.com/eliminacion-datos' },
};

export default function EliminacionDatosPage() {
  return (
    <main className="min-h-screen bg-white px-4 py-12 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-3xl">
        <h1 className="mb-8 text-3xl font-bold text-gray-900">
          Solicitud de Eliminación de Datos
        </h1>

        <section className="mb-8">
          <h2 className="mb-3 text-xl font-semibold text-gray-800">Cómo solicitar la eliminación de tus datos</h2>
          <p className="mb-4 text-gray-700 leading-relaxed">
            En Baird Service S.A.S respetamos tu derecho a la eliminación de datos personales conforme
            a la Ley 1581 de 2012 de Colombia. Si deseas que eliminemos tus datos personales de nuestra
            plataforma, puedes hacerlo de las siguientes maneras:
          </p>
        </section>

        <section className="mb-8">
          <h2 className="mb-3 text-xl font-semibold text-gray-800">Opción 1: Por correo electrónico</h2>
          <p className="text-gray-700 leading-relaxed">
            Envía un correo a <a href="mailto:baird@bairdservice.com" className="text-blue-600 hover:underline">baird@bairdservice.com</a> con
            el asunto &quot;Solicitud de eliminación de datos&quot; e incluye tu nombre completo y número de
            teléfono registrado.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="mb-3 text-xl font-semibold text-gray-800">Opción 2: Por WhatsApp</h2>
          <p className="text-gray-700 leading-relaxed">
            Escríbenos al WhatsApp de soporte {EMPRESA.whatsappSoporte} solicitando la eliminación de tus datos.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="mb-3 text-xl font-semibold text-gray-800">Datos que se eliminarán</h2>
          <p className="mb-2 text-gray-700">Al procesar tu solicitud, eliminaremos:</p>
          <ul className="list-disc pl-6 text-gray-700 space-y-1">
            <li>Tu información personal (nombre, teléfono, dirección).</li>
            <li>Historial de solicitudes de servicio.</li>
            <li>Fotografías y evidencias asociadas a tus servicios.</li>
            <li>Registros de comunicaciones por WhatsApp.</li>
          </ul>
        </section>

        <section className="mb-8">
          <h2 className="mb-3 text-xl font-semibold text-gray-800">Plazo de procesamiento</h2>
          <p className="text-gray-700 leading-relaxed">
            Tu solicitud será procesada en un plazo máximo de 15 días hábiles a partir de la recepción
            de la solicitud. Recibirás una confirmación una vez que tus datos hayan sido eliminados.
          </p>
        </section>

        <section className="mb-8">
          <h2 className="mb-3 text-xl font-semibold text-gray-800">Excepciones</h2>
          <p className="text-gray-700 leading-relaxed">
            Algunos datos podrán ser retenidos cuando exista una obligación legal o contractual que lo
            requiera, como registros contables o fiscales exigidos por la legislación colombiana.
          </p>
          <p className="mt-3 text-gray-700 leading-relaxed">
            Más información en nuestra{' '}
            <Link href="/politica-privacidad" className="text-blue-600 underline">Política de Privacidad y Tratamiento de Datos</Link>.
          </p>
        </section>
      </div>
    </main>
  );
}
