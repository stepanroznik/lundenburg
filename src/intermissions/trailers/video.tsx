import { Composition, registerRoot } from 'remotion';
import '../../weather/video/font.js';
import { trailerFps } from './display.js';
import { Trailer, type TrailerProps } from './Show.js';

registerRoot(() => <Composition id="ShowTrailer" component={Trailer} fps={trailerFps} width={1920} height={1080} durationInFrames={360}
  calculateMetadata={({ props }) => ({ durationInFrames: props.trailer.frames })} defaultProps={{} as TrailerProps}/>);
