import React from 'react';
import {Composition,registerRoot} from 'remotion';
import {Video,Project,compositionFrames,canvasSize} from './Video';
const Root=()=> <Composition id="Vide" component={Video} width={1920} height={1080} fps={30} durationInFrames={30} defaultProps={{project:{} as Project,media:''}} calculateMetadata={({props})=>({...canvasSize(props.project),durationInFrames:compositionFrames(props.project)})}/>;
registerRoot(Root);
