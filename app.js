(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const state = {
    running:false, watchId:null, map:null, gpsMarker:null, fusedMarker:null,
    accuracyCircle:null, gps:null, fused:null, origin:null, lastGps:null,
    lastMotionTime:null, velocity:{east:0,north:0,up:0},
    acceleration:{east:0,north:0,up:0}, distance:0, rows:[],
    motionHandler:null, orientationHandler:null, lastUi:0
  };

  const fmt = (n,d=6) => Number.isFinite(n) ? n.toFixed(d) : "--";
  const nowIso = () => new Date().toISOString();
  const setMessage = (s, bad=false) => { $("message").textContent=s; if(bad) $("status").className="pill error"; };
  const toLocal = (lat,lon,origin) => {
    const R=6378137, rad=Math.PI/180;
    return {east:(lon-origin.lon)*rad*R*Math.cos(origin.lat*rad), north:(lat-origin.lat)*rad*R};
  };
  const toGeo = (east,north,origin) => {
    const R=6378137, rad=Math.PI/180;
    return {lat:origin.lat+north/R/rad, lon:origin.lon+east/(R*Math.cos(origin.lat*rad))/rad};
  };
  const addRow = (type, gps, estimate, error, extra={}) => {
    const row={time:nowIso(),type,
      gpsLat:gps?.latitude ?? "",gpsLon:gps?.longitude ?? "",accuracy:gps?.accuracy ?? "",
      estimateLat:estimate?.latitude ?? "",estimateLon:estimate?.longitude ?? "",
      errorMeters:Number.isFinite(error)?error:"",velocityEast:state.velocity.east,
      velocityNorth:state.velocity.north,accelEast:state.acceleration.east,
      accelNorth:state.acceleration.north,...extra};
    state.rows.push(row);
    if(state.rows.length>5000) state.rows.shift();
    renderHistory();
  };

  function initMap(){
    if(!window.L){ $("map").textContent="地図ライブラリを読み込めませんでした。"; return; }
    state.map=L.map("map").setView([34.696692,133.926906],17);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",{
      maxZoom:19, attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }).addTo(state.map);
  }
  function updateMap(){
    if(!state.map || !state.gps || !state.fused) return;
    const g=[state.gps.latitude,state.gps.longitude];
    const fg=toGeo(state.fused.east,state.fused.north,state.origin);
    const f=[fg.lat,fg.lon];
    if(!state.gpsMarker) state.gpsMarker=L.circleMarker(g,{radius:7,color:"#1976d2",fillColor:"#1976d2",fillOpacity:.9}).addTo(state.map).bindTooltip("GPS");
    else state.gpsMarker.setLatLng(g);
    if(!state.fusedMarker) state.fusedMarker=L.circleMarker(f,{radius:7,color:"#15945b",fillColor:"#15945b",fillOpacity:.9}).addTo(state.map).bindTooltip("補正後");
    else state.fusedMarker.setLatLng(f);
    if(state.accuracyCircle) state.map.removeLayer(state.accuracyCircle);
    if(Number.isFinite(state.gps.accuracy)) state.accuracyCircle=L.circle(g,{radius:state.gps.accuracy,color:"#1976d2",weight:1,fillOpacity:.06}).addTo(state.map);
    state.map.panTo(g,{animate:false});
  }
  function render(){
    const g=state.gps, f=(state.fused && state.origin)
      ? toGeo(state.fused.east,state.fused.north,state.origin) : null;
    $("accuracy").textContent=g?`±${fmt(g.accuracy,1)}`:"--";
    $("speed").textContent=g?fmt(Math.hypot(state.velocity.east,state.velocity.north),2):"--";
    $("distance").textContent=fmt(state.distance,2);
    $("gpsLat").textContent=g?fmt(g.latitude,7):"--";
    $("gpsLon").textContent=g?fmt(g.longitude,7):"--";
    $("fusedLat").textContent=f?fmt(f.lat,7):"--";
    $("fusedLon").textContent=f?fmt(f.lon,7):"--";
    $("altitude").textContent=g&&g.altitude!=null?`${fmt(g.altitude,1)} m`:"取得不可";
    $("ax").textContent=fmt(state.acceleration.east,3);
    $("ay").textContent=fmt(state.acceleration.north,3);
    $("az").textContent=fmt(state.acceleration.up,3);
    $("vx").textContent=fmt(state.velocity.east,3);
    $("vy").textContent=fmt(state.velocity.north,3);
    $("vz").textContent=fmt(state.velocity.up,3);
    updateMap();
  }
  function renderHistory(){
    $("eventCount").textContent=`${state.rows.length}件`;
    const body=$("history");
    if(!state.rows.length){body.innerHTML='<tr><td colspan="4" class="empty">まだ履歴はありません</td></tr>';return;}
    body.innerHTML=state.rows.slice(-30).reverse().map(r=>{
      const time=new Date(r.time).toLocaleTimeString();
      const pos=r.gpsLat!==""?`${Number(r.gpsLat).toFixed(6)}, ${Number(r.gpsLon).toFixed(6)}`:"--";
      const err=r.errorMeters!==""?`${Number(r.errorMeters).toFixed(2)} m`:"--";
      return `<tr><td>${time}</td><td>${escapeHtml(r.type)}</td><td>${pos}</td><td>${err}</td></tr>`;
    }).join("");
    $("csvBtn").disabled=$("jsonBtn").disabled=false;
  }
  function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}

  // DeviceMotionEvent.acceleration は重力除去済みの値を優先する。
  // 端末姿勢を完全にワールド座標へ変換するには、別途姿勢推定・校正が必要。
  function onMotion(e){
    const a=e.acceleration;
    if(!a || a.x==null || a.y==null || a.z==null) {
      $("sensorState").textContent="加速度利用不可（GPSのみ）";
      return;
    }
    // 画面向きの回転だけを反映する簡易変換。端末の向きそのものの補正ではない。
    const angle=(screen.orientation?.angle ?? window.orientation ?? 0)*Math.PI/180;
    const x=a.x, y=a.y;
    state.acceleration.east=x*Math.cos(angle)-y*Math.sin(angle);
    state.acceleration.north=x*Math.sin(angle)+y*Math.cos(angle);
    state.acceleration.up=a.z;
    const t=performance.now();
    if(state.lastMotionTime!==null){
      const dt=(t-state.lastMotionTime)/1000;
      if(dt>0 && dt<0.1 && state.fused){
        // GPS補正間の短時間予測。加速度の積分ドリフトを抑えるため速度に弱い減衰を適用。
        const v=state.velocity, acc=state.acceleration;
        const de=v.east*dt+0.5*acc.east*dt*dt;
        const dn=v.north*dt+0.5*acc.north*dt*dt;
        v.east=(v.east+acc.east*dt)*0.995;
        v.north=(v.north+acc.north*dt)*0.995;
        v.up=(v.up+acc.up*dt)*0.995;
        state.fused.east+=de; state.fused.north+=dn;
        state.distance+=Math.hypot(de,dn);
      }
    }
    state.lastMotionTime=t;
    $("sensorState").textContent="加速度取得中";
  }

  function onGPS(pos){
    const c=pos.coords;
    const gps={latitude:c.latitude,longitude:c.longitude,altitude:c.altitude,accuracy:c.accuracy,timestamp:pos.timestamp};
    state.gps=gps;
    if(!state.origin){
      state.origin={lat:gps.latitude,lon:gps.longitude};
      state.fused={east:0,north:0};
      state.lastGps=gps;
      addRow("初期位置設定",gps,{latitude:gps.latitude,longitude:gps.longitude},0);
      render(); return;
    }
    const local=toLocal(gps.latitude,gps.longitude,state.origin);
    if(!state.fused) state.fused={...local};
    const before={...state.fused};
    const errE=local.east-state.fused.east, errN=local.north-state.fused.north;
    const error=Math.hypot(errE,errN);
    // GPS精度が良いほどGPSへ強く寄せる。精度値は受信機の推定値であり真の誤差ではない。
    const sigma=Math.max(3,Number.isFinite(gps.accuracy)?gps.accuracy:15);
    const gain=Math.min(0.85,Math.max(0.12, 8/(sigma+8)));
    state.fused.east+=errE*gain;
    state.fused.north+=errN*gain;
    // GPS差分から低周波の速度を補助推定。GPS時刻間隔が妥当な場合のみ使用。
    if(state.lastGps){
      const dt=(gps.timestamp-state.lastGps.timestamp)/1000;
      if(dt>0.5 && dt<10){
        const prev=toLocal(state.lastGps.latitude,state.lastGps.longitude,state.origin);
        const gpsVe=(local.east-prev.east)/dt, gpsVn=(local.north-prev.north)/dt;
        state.velocity.east=0.75*state.velocity.east+0.25*gpsVe;
        state.velocity.north=0.75*state.velocity.north+0.25*gpsVn;
      }
    }
    const fusedGeo=toGeo(state.fused.east,state.fused.north,state.origin);
    addRow("GPS誤差補正",gps,{latitude:fusedGeo.lat,longitude:fusedGeo.lon},error,{
      errorEast:errE,errorNorth:errN,positionGain:gain,
      beforeEast:before.east,beforeNorth:before.north,afterEast:state.fused.east,afterNorth:state.fused.north
    });
    state.lastGps=gps;
    render();
    $("status").textContent="計測中";
    $("status").className="pill live";
  }
  function onError(err){
    const messages={1:"位置情報の許可がありません。ブラウザ設定で許可してください。",2:"位置情報を取得できません。",3:"位置情報の取得がタイムアウトしました。"};
    setMessage(messages[err.code]||err.message,true);
  }

  async function requestMotionPermission(){
    if(typeof DeviceMotionEvent==="undefined") return false;
    if(typeof DeviceMotionEvent.requestPermission==="function"){
      const result=await DeviceMotionEvent.requestPermission();
      if(result!=="granted") throw new Error("モーションセンサーの利用が許可されませんでした。");
    }
    return true;
  }
  async function start(){
    if(!window.isSecureContext){setMessage("HTTPSまたはlocalhostで開いてください。",true);return;}
    if(!("geolocation" in navigator)){setMessage("このブラウザはGeolocation APIに対応していません。",true);return;}
    $("startBtn").disabled=true;
    try{
      const motionAvailable=await requestMotionPermission();
      if(motionAvailable){
        state.motionHandler=onMotion;
        window.addEventListener("devicemotion",state.motionHandler);
        $("sensorState").textContent="待機中";
      } else $("sensorState").textContent="非対応（GPSのみ）";
      state.watchId=navigator.geolocation.watchPosition(onGPS,onError,{
        enableHighAccuracy:true,maximumAge:0,timeout:20000
      });
      state.running=true;
      $("stopBtn").disabled=false;
      $("status").textContent="計測中";
      $("status").className="pill live";
      setMessage("計測を開始しました。GPSの初回取得まで数秒かかる場合があります。");
    }catch(e){
      $("startBtn").disabled=false;
      setMessage(e.message||"センサーを開始できませんでした。",true);
    }
  }
  function stop(){
    if(state.watchId!==null) navigator.geolocation.clearWatch(state.watchId);
    state.watchId=null;
    if(state.motionHandler) window.removeEventListener("devicemotion",state.motionHandler);
    state.motionHandler=null; state.running=false;
    $("startBtn").disabled=false;$("stopBtn").disabled=true;
    $("status").textContent="停止中";$("status").className="pill idle";
    setMessage("計測を停止しました。取得済みデータはCSV/JSONで保存できます。");
  }
  function download(name,content,type){
    const blob=new Blob([content],{type});
    const url=URL.createObjectURL(blob),a=document.createElement("a");
    a.href=url;a.download=name;a.click();URL.revokeObjectURL(url);
  }
  function csv(){
    if(!state.rows.length)return;
    const keys=Object.keys(state.rows[0]);
    const quote=v=>`"${String(v??"").replace(/"/g,'""')}"`;
    const body=[keys.map(quote).join(","),...state.rows.map(r=>keys.map(k=>quote(r[k])).join(","))].join("\r\n");
    download(`gps-correction-${Date.now()}.csv`,"\uFEFF"+body,"text/csv;charset=utf-8");
  }

  $("startBtn").addEventListener("click",start);
  $("stopBtn").addEventListener("click",stop);
  $("clearBtn").addEventListener("click",()=>{state.rows=[];renderHistory();});
  $("csvBtn").addEventListener("click",csv);
  $("jsonBtn").addEventListener("click",()=>download(`gps-correction-${Date.now()}.json`,JSON.stringify(state.rows,null,2),"application/json"));
  $("secureState").textContent=window.isSecureContext?"HTTPS接続":"HTTPSが必要";
  initMap();
  render();
})();