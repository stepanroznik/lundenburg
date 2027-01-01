import { Character as SharedCharacter } from '../../characters/Character.js';
import { weatherStyle } from '../characters.js';
import type { Mouth, Presenter, WeatherState } from '../model.js';

// Keep the weather-show contract while sharing the same rig with intermissions.
export function Character({ state, raise = 1, ...props }: { id: Presenter; frame: number; mouth?: Mouth; state: WeatherState; pointing: boolean; target?: [number, number]; walk?: boolean; tilt?: number; arm?: number; raise?: number }) {
  const style = weatherStyle(state);
  // The pointer arm rises from rest to the city instead of snapping there.
  const target = props.target ?? [400, -100];
  const arm = props.pointing && raise < 1 ? 58 + (Math.atan2(target[1] - 115, target[0] - 65) * 180 / Math.PI - 58) * raise : props.arm;
  return <SharedCharacter {...props} {...(arm === undefined ? {} : { arm })} outfit={style.outfit as 'scarf' | 'raincoat' | 'summer' | 'everyday'} prop={style.prop === 'umbrella' ? 'umbrella' : style.prop === 'fan' ? 'fan' : 'pointer'} {...(state === 'snow' ? { ambient: 'snow' as const } : state === 'windy' ? { ambient: 'wind' as const } : {})}/>;
}
