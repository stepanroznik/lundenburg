import type { WeatherState } from './model.js';
/** Which quiet sound belongs to the weather; shared by the renderer and the browser. */
export const conditionSound = (state?: WeatherState): 'rain' | 'thunder' | 'wind' | undefined => {
  if (!state) return undefined;
  if (['rain', 'drizzle', 'showers', 'heavy-rain'].includes(state)) return 'rain';
  if (state === 'thunderstorm') return 'thunder';
  return state === 'windy' ? 'wind' : undefined;
};
