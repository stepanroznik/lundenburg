import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {adEncodeArgs, AdIngestService} from '../src/ads.js';
import {LkpDatabase} from '../src/database.js';
import {pictureEndsEarlyMs, type ProbeResult} from '../src/media.js';
import {config} from './helpers.js';

test('ad fallback requests bounded source quality and never exposes provider stderr',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lkp-ad-ingest-'));
  const app=config(root),previous=process.env.LKP_YT_DLP;
  app.advertising={enabled:true,root:path.join(root,'ads'),programmeInterval:2,minEditorialMinutes:35,targetSeconds:{min:30,max:60},searchWindowMinutes:5,minimumBreakpointScore:12,bumperManifest:path.join(root,'bumpers.json')};
  const downloader=path.join(root,'downloader'),args=path.join(root,'download-args');
  fs.writeFileSync(downloader,`#!/bin/sh
if [ "$1" = --dump-single-json ]; then
  printf '%s\\n' '{"id":"fixture-ad","title":"Fixture ad"}'
  exit 0
fi
printf '%s\\n' "$@" > '${args}'
printf '%s\\n' 'https://example.invalid/?signature=sentinel-sensitive-value' >&2
exit 1
`,{mode:0o700});
  const db=new LkpDatabase(app.storage.database);
  try {
    process.env.LKP_YT_DLP=downloader;
    await assert.rejects(new AdIngestService(app,db).ingest('https://www.youtube.com/watch?v=fixture-ad'),error=>{
      assert.ok(error instanceof Error);assert.match(error.message,/failed \(1\)/);
      assert.doesNotMatch(error.message,/sentinel|signature|example\.invalid/);return true;
    });
    const selection=fs.readFileSync(args,'utf8');
    assert.match(selection,/height>=360/);assert.match(selection,/height<=1080/);
    assert.match(selection,/height,vcodec:h264/);
  }finally{db.close();if(previous===undefined)delete process.env.LKP_YT_DLP;else process.env.LKP_YT_DLP=previous;fs.rmSync(root,{recursive:true,force:true});}
});

test('an ad whose sound outlasts its picture holds the last frame to the end',{skip:spawnSync('ffmpeg',['-version']).status!==0},()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lkp-ad-ingest-'));
  try {
    const source=path.join(root,'source.mkv'),output=path.join(root,'ad.mp4');
    assert.equal(spawnSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=640x360:rate=24:duration=2','-f','lavfi','-i','sine=frequency=440:duration=3.2',
      '-c:v','libx264','-preset','ultrafast','-c:a','aac',source]).status,0);
    const probe=(file:string)=>JSON.parse(spawnSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',file]).stdout.toString()) as ProbeResult;
    assert.ok(pictureEndsEarlyMs(probe(source))>1000);
    const seconds=Number(probe(source).format.duration);
    assert.equal(spawnSync('ffmpeg',adEncodeArgs(source,output,seconds,config(root))).status,0);
    assert.ok(Math.abs(Number(probe(output).format.duration)-seconds)<=.04);
    assert.ok(pictureEndsEarlyMs(probe(output))<=40);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
