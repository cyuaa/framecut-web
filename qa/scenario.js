const get = id => document.getElementById(id);
const sleep = t => new Promise(r => setTimeout(r,t));
const wait = async (test, name, timeout=20000) => {
  const end=Date.now()+timeout;
  while (Date.now()<end) {
    if(test()) return;
    if(get('statusBox')?.classList.contains('error')) throw Error(name+' / '+get('status').textContent);
    await sleep(100);
  }
  throw Error('Timeout '+name+' / '+get('status')?.textContent+' / '+get('details')?.textContent);
};
try {
  const video=get('video');
  await wait(()=>video.readyState>=1 && !get('next').disabled,'sample');
  const blob=await (await fetch('./assets/road.mp4')).blob();
  const transfer=new DataTransfer(); transfer.items.add(new File([blob],'test-ride.mp4',{type:'video/mp4'}));
  get('pick').files=transfer.files; get('pick').dispatchEvent(new Event('change',{bubbles:true}));
  await wait(()=>get('source').textContent==='test-ride.mp4' && video.readyState>=1 && !get('next').disabled,'local MP4');
  get('rate').value='2';get('rate').dispatchEvent(new Event('change')); await video.play();await wait(()=>video.currentTime>0.1,'2x playback');video.pause();
  get('command').value='导出第72帧的原图';get('commandForm').requestSubmit();get('execute').click();
  await wait(()=>get('count').textContent==='1','PNG original');
  const image=new DataView(await (await fetch(document.querySelector('#results a').href)).arrayBuffer());
  if(image.getUint32(0)!==0x89504e47 || image.getUint32(16)!==960 || image.getUint32(20)!==540) throw Error('PNG source dimensions');
  get('start').value='2';get('end').value='2.5';get('stride').value='3';get('batch').click();
  await wait(()=>get('count').textContent==='2','ZIP frames');
  const zip=new DataView(await (await fetch(document.querySelector('#results a').href)).arrayBuffer());
  if(zip.getUint32(0)!==0x504b0304 || zip.getUint16(zip.byteLength-12,true)!==5) throw Error('ZIP entries');
  get('command').value='把第2到8秒剪成2倍速';get('commandForm').requestSubmit();get('execute').click();
  await wait(()=>get('count').textContent==='3','encoded MP4',110000);
  const rendered=document.createElement('video');rendered.playsInline=true;rendered.muted=true;rendered.preload='auto';document.body.append(rendered);rendered.src=document.querySelector('#results a').href;
  await wait(()=>Number.isFinite(rendered.duration),'rendered metadata');
  if(Math.abs(rendered.duration-3)>0.1)throw Error('rendered duration '+rendered.duration);
  return 'PASS iPhone simulator WebKit: public HTTPS, local File, 2x playback, frame 72 PNG 960x540, 4-frame ZIP and '+rendered.duration+'s MP4.';
} catch (e) {return 'FAIL '+e.message;}
