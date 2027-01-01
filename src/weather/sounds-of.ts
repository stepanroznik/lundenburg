import type { WeatherState } from './model.js';
/** Which quiet sound belongs to the weather; shared by the renderer and the browser. */
export const conditionSound = (state?: WeatherState): 'rain' | 'thunder' | 'wind' | 'snow' | 'sun' | undefined => {
  if (!state) return undefined;
  if (['rain', 'drizzle', 'showers', 'heavy-rain'].includes(state)) return 'rain';
  if (state === 'thunderstorm') return 'thunder';
  if (state === 'windy') return 'wind';
  if (state === 'snow' || state === 'cold') return 'snow';
  return ['clear', 'hot', 'partly-cloudy'].includes(state) ? 'sun' : undefined;
};
