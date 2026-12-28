import type { RelayLanguage } from '../../shared/types/domain'

const messages = {
  en: {
    'nav.dashboard': 'Dashboard',
    'nav.rules': 'Rules',
    'nav.templates': 'Templates',
    'nav.activity': 'Activity',
    'nav.files': 'Imported Files',
    'nav.plugins': 'Plug-ins',
    'nav.settings': 'Settings',
    'nav.main': 'Main navigation',
    'nav.notifications': 'Notifications',
    'settings.language': 'Language',
    'settings.languageHint': 'Choose the interface language. More screens can be translated by adding messages to the language catalogs.',
    'settings.autoUpdates': 'Install updates automatically',
    'settings.autoUpdatesHint': 'Off by default. Signed Relay releases with an update feed download in the background and install when you quit.',
    'settings.networkTitle': 'Advanced network features',
    'settings.networkHint': 'Network access is off by default.',
    'settings.localApi': 'Local API',
    'settings.localApiHint': 'Lets authenticated programs on this PC inspect rules and request runs of enabled rules.',
    'settings.webhooks': 'Allow webhook actions',
    'settings.webhooksHint': 'Lets rules send HTTPS requests. Webhooks stay blocked until you turn this on.'
  },
  es: {
    'nav.dashboard': 'Panel',
    'nav.rules': 'Reglas',
    'nav.templates': 'Plantillas',
    'nav.activity': 'Actividad',
    'nav.files': 'Archivos importados',
    'nav.plugins': 'Complementos',
    'nav.settings': 'Configuración',
    'nav.main': 'Navegación principal',
    'nav.notifications': 'Notificaciones',
    'settings.language': 'Idioma',
    'settings.languageHint': 'Elige el idioma de la interfaz. Puedes traducir más pantallas añadiendo mensajes al catálogo.',
    'settings.autoUpdates': 'Instalar actualizaciones automáticamente',
    'settings.autoUpdatesHint': 'Desactivado de forma predeterminada. Las versiones firmadas de Relay con un canal de actualización se descargan en segundo plano y se instalan al salir.',
    'settings.networkTitle': 'Funciones de red avanzadas',
    'settings.networkHint': 'El acceso a la red está desactivado de forma predeterminada.',
    'settings.localApi': 'API local',
    'settings.localApiHint': 'Permite que programas autenticados en este equipo consulten reglas y ejecuten las que están activadas.',
    'settings.webhooks': 'Permitir acciones webhook',
    'settings.webhooksHint': 'Permite que las reglas envíen solicitudes HTTPS. Los webhooks siguen bloqueados hasta que actives esta opción.'
  }
} satisfies Record<RelayLanguage, Record<string, string>>

/** Small typed catalog boundary so additional screens/languages can be translated incrementally. */
export function translate(language: RelayLanguage, key: keyof typeof messages.en): string {
  return messages[language][key] ?? messages.en[key]
}
