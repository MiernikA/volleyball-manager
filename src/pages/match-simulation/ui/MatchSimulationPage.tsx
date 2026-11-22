/* eslint-disable no-irregular-whitespace */
import {useEffect,useMemo,useState} from 'react';
import {ArrowRightLeft,ChevronLeft,ChevronRight,Dices,Pause,Play,Shield,SkipBack,SkipForward,TrendingUp,UserPlus} from 'lucide-react';
import fieldBackground from './field.png';
import {loadPlayerDataset,seasonStartYear,type Player as DatasetPlayer,type PlayerPosition} from '@/shared/player-data';
import {profileForPlayer} from '../lib/player-profiles';
import {createSeededRng,rallyFrames,simulateMatch,summarizeMatch,type MatchInput,type MatchResult,type ProfileResolution,type RallyFrame} from '../model';
import {describeAction,rallyHeadline} from './rally-narration';

type TeamId='A'|'B';
type RotationPosition=1|2|3|4|5|6;
type TeamSnapshot={id:TeamId;name:string;playerIdsByRotation:Record<RotationPosition,string|null>;liberoId:string|null};
/** Zawodnik z bazy wraz z rozwiązanym profilem symulacyjnym (SIM-02). */
type Player=DatasetPlayer&{profile:ProfileResolution};

const positions:RotationPosition[]=[1,2,3,4,5,6];
const backRowPositions:RotationPosition[]=[5,6,1];
const courtOrder:Record<TeamId,RotationPosition[]>={A:[4,3,2,5,6,1],B:[2,3,4,1,6,5]};
const roleClass:Record<PlayerPosition,string>={S:'r-s',OPP:'r-opp',OH:'r-oh',MB:'r-mb',L:'r-l'};
const events=[['01:11','Rozegranie akcji…'],['01:10','Atak!'],['01:10','Blok!'],['01:09','Obrona!'],['01:09','Punkt dla Drużyny A! (18:15)']];

type Simulation={teams:Record<TeamId,TeamSnapshot>;seed:string;result:MatchResult;frames:RallyFrame[]};
/** Podświetlenie zawodników biorących udział w oglądanej wymianie. */
type RallyHighlight={serving:TeamId;involved:Set<string>;scorer:string};
const replaySpeeds=[1,2,4];
/** Czas wyświetlania wymiany w odtwarzaniu: dłuższe akcje trwają dłużej. */
const rallyDuration=(frame:RallyFrame,speed:number)=>(900+450*frame.event.actions.length)/speed;

/** Zamienia składy z ekranu przygotowania na wejście silnika. Wywoływać tylko dla poprawnych składów. */
function toMatchInput(teams:Record<TeamId,TeamSnapshot>,players:Map<string,Player>):MatchInput{
  const team=(snapshot:TeamSnapshot)=>{
    const ids=[...positions.map(position=>snapshot.playerIdsByRotation[position]!),...(snapshot.liberoId?[snapshot.liberoId]:[])];
    return {
      name:snapshot.name,
      rotation:{1:snapshot.playerIdsByRotation[1]!,2:snapshot.playerIdsByRotation[2]!,3:snapshot.playerIdsByRotation[3]!,4:snapshot.playerIdsByRotation[4]!,5:snapshot.playerIdsByRotation[5]!,6:snapshot.playerIdsByRotation[6]!},
      liberoId:snapshot.liberoId,
      players:ids.map(id=>{
        const player=players.get(id)!;
        if(!player.profile.ok)throw new Error(`Zawodnik ${id} nie ma poprawnego profilu`);
        return {id,name:player.displayName,role:player.position,profile:player.profile.profile};
      }),
    };
  };
  return {teams:{A:team(teams.A),B:team(teams.B)}};
}

const ageOf=(date:string|null)=>{if(!date)return null;const birth=new Date(date),today=new Date();let age=today.getFullYear()-birth.getFullYear();if(today.getMonth()<birth.getMonth()||(today.getMonth()===birth.getMonth()&&today.getDate()<birth.getDate()))age--;return age};
const initials=(player:Player)=>`${player.firstName[0]??''}${player.lastName[0]??''}`;

/** Libero wchodzi za środkowego z drugiej linii — z wyjątkiem środkowego, który właśnie zagrywa (jak w silniku). */
function getCourtLineup(team:TeamSnapshot,players:Map<string,Player>,serving=false){
  const libero=team.liberoId?players.get(team.liberoId):undefined;
  const liberoPosition=libero?backRowPositions.filter(position=>!(serving&&position===1)).find(position=>{const id=team.playerIdsByRotation[position];return id&&players.get(id)?.position==='MB'}):undefined;
  return positions.flatMap(position=>{
    const id=team.playerIdsByRotation[position],assignedPlayer=id?players.get(id):undefined;
    if(!assignedPlayer)return [];
    const replacedPlayer=position===liberoPosition?assignedPlayer:undefined;
    return [{player:replacedPlayer&&libero?libero:assignedPlayer,position,replacedPlayer}];
  });
}

function validateTeam(team:TeamSnapshot,players:Map<string,Player>){
  const ids=positions.map(position=>team.playerIdsByRotation[position]);
  const selected=ids.filter((id):id is string=>Boolean(id));
  const all=[...selected,...(team.liberoId?[team.liberoId]:[])];
  const counts:Record<Exclude<PlayerPosition,'L'>,number>={S:0,OPP:0,OH:0,MB:0};
  selected.forEach(id=>{const position=players.get(id)?.position;if(position&&position!=='L')counts[position]++});
  const missing=6-selected.length;
  const reasons:string[]=[];
  if(missing)reasons.push(`${missing} ${missing===1?'wolne miejsce':'wolne miejsca'} w rotacji`);
  if(!team.liberoId)reasons.push('brak libero');
  if(new Set(all).size!==all.length)reasons.push('zawodnik występuje więcej niż raz');
  if(all.some(id=>!players.has(id)))reasons.push('niedostępny zawodnik');
  if(selected.some(id=>players.get(id)?.position==='L')||(team.liberoId&&players.get(team.liberoId)?.position!=='L'))reasons.push('libero na nieprawidłowej pozycji');
  if(selected.length===6&&(counts.S!==1||counts.OPP!==1||counts.OH!==2||counts.MB!==2))reasons.push('wymagany skład: 1 S, 1 OPP, 2 OH i 2 MB');
  const noProfile=all.map(id=>players.get(id)).filter((player):player is Player=>Boolean(player&&!player.profile.ok));
  if(noProfile.length)reasons.push(`niepoprawny profil symulacyjny: ${noProfile.map(player=>player.lastName).join(', ')}`);
  return reasons;
}

function CourtPlayer({player,position,replacedPlayer,highlight}:{player:Player;position:RotationPosition;replacedPlayer?:Player;highlight?:RallyHighlight}){
  const substitution=replacedPlayer?` · za ${replacedPlayer.displayName}`:'';
  const state=highlight?.scorer===player.id?'rally-scorer':highlight?.involved.has(player.id)?'rally-involved':'';
  return <div className={`court-player rotation-${position} ${replacedPlayer?'libero-substitution':''} ${state}`} title={`${player.displayName} · ${player.position} · strefa ${position}${substitution}`}>
    <i>{player.photoUrl?<img src={player.photoUrl} alt=""/>:initials(player)}</i>
    <span><b className={roleClass[player.position]}>{player.position}</b>{player.lastName}</span>
  </div>;
}

function MatchArena({teams,players,loading,error,onRandomize,highlight}:{teams:Record<TeamId,TeamSnapshot>;players:Map<string,Player>;loading:boolean;error:string|null;onRandomize:()=>void;highlight?:RallyHighlight}){
  const issues={A:validateTeam(teams.A,players),B:validateTeam(teams.B,players)};
  const incomplete=loading||Boolean(error)||issues.A.length>0||issues.B.length>0;
  return <div className={`arena panel ${incomplete?'arena-incomplete':''}`} aria-label="Boisko podczas symulacji meczu" style={{backgroundImage:`url(${fieldBackground})`}}>
    {!loading&&(['A','B'] as TeamId[]).map(team=>{
      const lineup=getCourtLineup(teams[team],players,highlight?.serving===team).sort((a,b)=>a.player.id.localeCompare(b.player.id));
      return <div className={`court-team ${team==='A'?'blue-team':'red-team'}`} key={team}>{lineup.map(({player,position,replacedPlayer})=><CourtPlayer player={player} position={position} replacedPlayer={replacedPlayer} highlight={highlight} key={`${team}-${player.id}`}/>)}</div>;
    })}
    {incomplete&&<div className="arena-message" role="status"><Shield/><strong>{loading?'Wczytywanie składów…':error??'Nie można rozpocząć symulacji'}</strong>{!loading&&!error&&<>{issues.A.length>0&&<p><b>{teams.A.name}:</b> {issues.A.join(', ')}</p>}{issues.B.length>0&&<p><b>{teams.B.name}:</b> {issues.B.join(', ')}</p>}<a href="#squad">Uzupełnij składy w „Przygotowaniu meczu”</a><button className="debug-randomize" onClick={onRandomize}><Dices/>albo wylosuj składy <small>DEBUG</small></button></>}</div>}
  </div>;
}

function TeamLineup({team,players}:{team:TeamSnapshot;players:Map<string,Player>}){
  const libero=team.liberoId?players.get(team.liberoId):undefined;
  return <aside className="match-left panel"><h2>{team.name}</h2><div className="lineup-court">{courtOrder.A.map((position,index)=>{const id=team.playerIdsByRotation[position],player=id?players.get(id):undefined;return <div className={`lineup-player lp${index+1}`} key={position}><b>{position}</b><span>{player?`${player.lastName} · ${player.position}`:'Wolne miejsce'}</span></div>})}</div><h3>Libero</h3><div className="libero-card"><span>{libero?.displayName??'Nie wybrano'}</span><small>{libero?`Wzrost: ${libero.heightCm??'—'} cm　|　Wiek: ${ageOf(libero.birthDate)??'—'} lat`:'Uzupełnij skład przed symulacją'}</small></div><h3>Taktyka meczowa <small className="mock-label">MOCK</small></h3><label className="mock-control">Ustawienie <select disabled title="Makieta — ta funkcja nie jest jeszcze dostępna"><option>Standardowe (6-2)</option></select></label><label className="mock-control">Styl gry <select disabled title="Makieta — ta funkcja nie jest jeszcze dostępna"><option>Zrównoważony</option></select></label><div className="risk mock-control"><span>Poziom ryzyka</span><button disabled>Niski</button><button disabled className="on">Średni</button><button disabled>Wysoki</button></div></aside>;
}

function StatBar({label,a,b,format=String}:{label:string;a:number;b:number;format?:(value:number)=>string}){
  const total=a+b,share=total?a/total:0.5;
  return <div><span>{format(a)}</span><label>{label}<i><b style={{width:`${share*96}%`}}/><em style={{width:`${(1-share)*96}%`}}/></i></label><span>{format(b)}</span></div>;
}

function ReplayBar({frames,cursor,playing,speed,onSeek,onTogglePlay,onSpeed}:{frames:RallyFrame[];cursor:number;playing:boolean;speed:number;onSeek:(index:number)=>void;onTogglePlay:()=>void;onSpeed:(speed:number)=>void}){
  const frame=frames[cursor],last=frames.length-1;
  const setStarts=frames.flatMap((candidate,index)=>index===0||candidate.event.set!==frames[index-1].event.set?[{set:candidate.event.set,index}]:[]);
  return <div className="replay-bar" role="toolbar" aria-label="Odtwarzanie meczu punkt po punkcie">
    <div className="replay-buttons"><button onClick={()=>onSeek(0)} disabled={cursor===0} title="Pierwsza akcja meczu"><SkipBack/></button><button onClick={()=>onSeek(cursor-1)} disabled={cursor===0} title="Poprzednia akcja (←)"><ChevronLeft/>Poprzednia</button><button className="primary" onClick={onTogglePlay} disabled={cursor===last&&!playing} title="Odtwarzaj / pauza (spacja)">{playing?<><Pause/>Pauza</>:<><Play/>Odtwarzaj</>}</button><button onClick={()=>onSeek(cursor+1)} disabled={cursor===last} title="Następna akcja (→)">Następna<ChevronRight/></button><button onClick={()=>onSeek(last)} disabled={cursor===last} title="Wynik końcowy"><SkipForward/></button></div>
    <span className="replay-position">Set {frame.event.set} · akcja <b>{cursor+1}</b>/{frames.length}</span>
    <div className="replay-sets">{setStarts.map(({set,index})=><button key={set} className={frame.event.set===set?'on':''} onClick={()=>onSeek(index)} title={`Przejdź do początku seta ${set}`}>Set {set}</button>)}</div>
    <div className="replay-speed">{replaySpeeds.map(value=><button key={value} className={speed===value?'on':''} onClick={()=>onSpeed(value)} title="Tempo odtwarzania">×{value}</button>)}</div>
  </div>;
}

/** Relacja z oglądanej wymiany: każde zagranie po kolei i punkt na końcu. */
function RallyCommentary({frame,isLast,result,teams,nameOf}:{frame:RallyFrame;isLast:boolean;result:MatchResult;teams:Record<TeamId,TeamSnapshot>;nameOf:(id:string)=>string}){
  const {event}=frame;
  return <>
    <ol className="rally-steps">{event.actions.map((action,index)=><li key={index} className={action.side==='A'?'side-a':'side-b'}><small>{teams[action.side].name}</small>{describeAction(action,nameOf,event.actions[index-1])}</li>)}</ol>
    <p className="hot"><time>{event.score.A}:{event.score.B}</time><span>{rallyHeadline(event,nameOf)} → punkt dla {teams[event.winner].name}</span></p>
    {frame.endsSet&&<p className="hot"><time>Set {event.set}</time><span>Koniec seta {event.score.A}:{event.score.B} — wygrywa {teams[event.winner].name}</span></p>}
    {isLast&&<p className="hot"><time>Mecz</time><span>{teams[result.winner].name} wygrywa {result.setsWon[result.winner]}:{result.setsWon[result.winner==='A'?'B':'A']} po {result.totalRallies} wymianach.</span></p>}
  </>;
}

export function MatchSimulationPage({teams,onRotateTeam,onRandomizeTeams}:{teams:Record<TeamId,TeamSnapshot>;onRotateTeam:(team:TeamId)=>void;onRandomizeTeams:(players:Player[])=>boolean}){
  const[data,setData]=useState<Player[]>([]),[error,setError]=useState<string|null>(null);
  useEffect(()=>{let active=true;loadPlayerDataset().then(dataset=>{
    // Profil liczony raz przy wczytaniu, deterministycznie — bez losowania przy każdym meczu.
    const context={seasonStartYear:seasonStartYear(dataset.metadata)};
    if(active)setData(dataset.players.map(player=>({...player,profile:profileForPlayer(player,context.seasonStartYear)})));
  }).catch(()=>{if(active)setError('Nie udało się wczytać danych zawodników')});return()=>{active=false}},[]);
  const players=useMemo(()=>new Map(data.map(player=>[player.id,player])),[data]);
  const[simulation,setSimulation]=useState<Simulation|null>(null);
  const[cursor,setCursor]=useState(0),[playing,setPlaying]=useState(false),[speed,setSpeed]=useState(1);
  // Wynik dotyczy konkretnych składów — każda zmiana drużyn (np. przejście, losowanie) go unieważnia.
  const current=simulation?.teams===teams?simulation:null;
  const result=current?.result??null,frames=current?.frames;
  const frame=frames?.[cursor];
  const isLast=Boolean(frames&&cursor===frames.length-1);
  const isPlaying=playing&&Boolean(frame)&&!isLast;
  const ready=data.length>0&&validateTeam(teams.A,players).length===0&&validateTeam(teams.B,players).length===0;
  // Wynik i statystyki pokazują stan meczu w oglądanej chwili, a nie od razu wynik końcowy.
  const stats=useMemo(()=>frames?summarizeMatch(frames.slice(0,cursor+1).map(candidate=>candidate.event)):null,[frames,cursor]);
  const displayTeams=useMemo(()=>frame?{A:{...teams.A,playerIdsByRotation:{...frame.rotations.A}},B:{...teams.B,playerIdsByRotation:{...frame.rotations.B}}}:teams,[frame,teams]);
  const highlight=useMemo<RallyHighlight|undefined>(()=>frame?{serving:frame.event.serving,involved:new Set(frame.event.actions.map(action=>action.playerId)),scorer:frame.event.playerId}:undefined,[frame]);
  const server=frame?players.get(frame.event.serverId):getCourtLineup(teams.A,players).find(slot=>slot.position===1)?.player;
  const nameOf=(id:string)=>players.get(id)?.lastName??id;
  const seek=(index:number)=>{if(frames)setCursor(Math.max(0,Math.min(frames.length-1,index)))};
  const stopAndSeek=(index:number)=>{setPlaying(false);seek(index)};
  useEffect(()=>{if(!isPlaying||!frame)return;const timer=setTimeout(()=>setCursor(index=>index+1),rallyDuration(frame,speed));return()=>clearTimeout(timer)},[isPlaying,frame,speed]);
  useEffect(()=>{
    if(!frames)return;
    const onKey=(event:KeyboardEvent)=>{
      if(event.target instanceof HTMLElement&&event.target.closest('input,select,textarea,button'))return;
      if(event.key==='ArrowRight'){setPlaying(false);setCursor(index=>Math.min(frames.length-1,index+1))}
      else if(event.key==='ArrowLeft'){setPlaying(false);setCursor(index=>Math.max(0,index-1))}
      else if(event.key===' ')setPlaying(value=>!value);
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown',onKey);return()=>window.removeEventListener('keydown',onKey);
  },[frames]);
  const randomize=()=>{if(!onRandomizeTeams(data))setError('Za mało zawodników w bazie, aby wylosować dwa składy')};
  const simulate=()=>{const seed=Math.random().toString(36).slice(2,8);const input=toMatchInput(teams,players);const matchResult=simulateMatch(input,createSeededRng(seed));setSimulation({teams,seed,result:matchResult,frames:rallyFrames(matchResult,input)});setCursor(0);setPlaying(false)};
  const percent=(value:number,of:number)=>of?Math.round(value/of*100):0;
  const setsSoFar=result&&frame?result.sets.filter(set=>set.number<frame.event.set||(set.number===frame.event.set&&frame.endsSet)):[];
  const history=frames?frames.slice(0,cursor+1).map((candidate,index)=>({candidate,index})).reverse():[];
  return <div className="match-page">
    <section className="scoreboard"><div className="score-team blue"><Shield/><span><b>{teams.A.name}</b><small>DRUŻYNA A</small></span></div><div className="score"><small>SETY <b>{frame?.setsWon.A??0}</b></small><strong>{frame?.event.score.A??0}</strong><span>{frame&&frames?<>{isLast?'KONIEC MECZU':`SET ${frame.event.set} · AKCJA ${cursor+1}/${frames.length}`}<em>{setsSoFar.length?setsSoFar.map(set=>`${set.points.A}:${set.points.B}`).join(' · '):'—'}</em><em className="seed">seed: {current!.seed}</em></>:<>PRZED MECZEM<em>00:00:00</em></>}</span><strong>{frame?.event.score.B??0}</strong><small>SETY <b>{frame?.setsWon.B??0}</b></small></div><div className="score-team red"><Shield/><span><b>{teams.B.name}</b><small>DRUŻYNA B</small></span></div></section>
    <div className="match-grid">
      <TeamLineup team={teams.A} players={players}/>
      <section className="match-center"><MatchArena teams={displayTeams} players={players} loading={!data.length&&!error} error={error} onRandomize={randomize} highlight={highlight}/><div className="serve-bar"><button className="debug-rotation" onClick={()=>onRotateTeam('A')} title={`Wykonaj przejście: ${teams.A.name}`}><ArrowRightLeft/>Przejście A <small>DEBUG</small></button><span>Zagrywka: <b>{server?'1':'—'}</b> {server?.lastName??'oczekuje'}{frame&&<> · {teams[frame.event.serving].name}</>}</span><div className="debug-sim"><button onClick={randomize} disabled={!data.length} title="Wylosuj dwa rozłączne składy zgodne z pozycjami (1 S, 1 OPP, 2 OH, 2 MB + libero)"><Dices/>Losowe składy <small>DEBUG</small></button><button onClick={simulate} disabled={!ready} title={ready?'Rozegraj cały mecz silnikiem SIM-01 z losowym seedem i obejrzyj go punkt po punkcie':'Uzupełnij oba składy, aby uruchomić symulację'}><Play/>Symuluj mecz <small>DEBUG</small></button></div><button className="debug-rotation" onClick={()=>onRotateTeam('B')} title={`Wykonaj przejście: ${teams.B.name}`}><ArrowRightLeft/>Przejście B <small>DEBUG</small></button></div>{frames&&<ReplayBar frames={frames} cursor={cursor} playing={isPlaying} speed={speed} onSeek={stopAndSeek} onTogglePlay={()=>setPlaying(!isPlaying)} onSpeed={setSpeed}/>}<div className="match-bottom"><article className="panel match-log"><h3>Przebieg meczu</h3>{frames?<div>{history.map(({candidate,index})=><button key={candidate.event.seq} className={`${index===cursor?'on':''} ${candidate.event.winner==='A'?'side-a':'side-b'}`} onClick={()=>stopAndSeek(index)}><time>S{candidate.event.set} {candidate.event.score.A}:{candidate.event.score.B}</time>{rallyHeadline(candidate.event,nameOf)}</button>)}</div>:events.map(event=><p key={event.join()}><time>{event[0]}</time>{event[1]}</p>)}</article><article className="panel stats-bars"><h3>Statystyki meczu</h3>{stats?<><StatBar label="Skończone ataki" a={stats.A.attackKills} b={stats.B.attackKills}/><StatBar label="Blok" a={stats.A.blockPoints} b={stats.B.blockPoints}/><StatBar label="Zagrywka (asy)" a={stats.A.aces} b={stats.B.aces}/><StatBar label="Błędy własne" a={stats.A.errors} b={stats.B.errors}/><StatBar label="Wygrane przyjęcia" a={percent(stats.A.sideOuts,stats.A.receptions)} b={percent(stats.B.sideOuts,stats.B.receptions)} format={value=>`${value}%`}/></>:[['Atak','0%','0%'],['Blok','0','0'],['Zagrywka (asy)','0','0'],['Błędy własne','0','0'],['Przyjęcie pozytywne','0%','0%']].map(stat=><div key={stat[0]}><span>{stat[1]}</span><label>{stat[0]}<i><b/><em/></i></label><span>{stat[2]}</span></div>)}</article><article className="panel momentum"><h3>Momentum meczu</h3><TrendingUp/><div className="chart-line"/></article></div></section>
      <aside className="match-right"><article className="panel live"><h2>{frame?'Przebieg akcji':'Komentarz na żywo'} <b>● {frame?isPlaying?'NA ŻYWO':isLast?'KONIEC':'PAUZA':ready?'GOTOWI':'GOTOWOŚĆ'}</b></h2>{frame&&result?<RallyCommentary frame={frame} isLast={isLast} result={result} teams={teams} nameOf={nameOf}/>:<p><time>—</time><span>{ready?'Składy gotowe — kliknij „Symuluj mecz”.':'Uzupełnij oba składy, aby rozpocząć symulację.'}</span></p>}</article><p className="mock-notice">Pozostałe elementy sterujące są makietą i pozostają chwilowo nieaktywne.</p><article className="panel quick mock-panel"><h3>Szybkie akcje <small className="mock-label">MOCK</small></h3><div><button disabled className="primary" title="Makieta — ta funkcja nie jest jeszcze dostępna"><Pause/>Przerwa</button><button disabled title="Makieta — ta funkcja nie jest jeszcze dostępna"><ArrowRightLeft/>Zmiana</button><button disabled title="Makieta — ta funkcja nie jest jeszcze dostępna"><Shield/>Zmiana taktyki</button></div></article><article className="panel bench mock-panel"><h3>Zmiany ({teams.A.name}) <small className="mock-label">MOCK</small></h3><p><b>—</b><span>Ławka rezerwowych nie jest jeszcze skonfigurowana</span><button disabled title="Makieta — ta funkcja nie jest jeszcze dostępna"><UserPlus/></button></p></article></aside>
    </div>
  </div>;
}
