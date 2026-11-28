/* 周报预览：图表渲染 + 就地编辑保存 + 16:9 PDF 导出 */
const BOOT = JSON.parse(document.getElementById('bootstrap').textContent);
const DATA = BOOT.data;
const SLIDES = BOOT.slides;
const WEEK = BOOT.week;
const charts = {};

const C = { accent:'#9fc6e0', cyan:'#2aa79b', up:'#e0655a', down:'#3fae7c',
  blue:'#5aa7d6', amber:'#d9a441', purple:'#9a86c8', gray:'#6b7885' };
const FONT = '-apple-system, "PingFang SC", sans-serif';
// 分位虚线/徽章：哑光实色，徽章深底白字保证对比度
const QL = { lo:{line:'#4fb383',badge:'#2c7d5b'}, mid:{line:'#5aa7d6',badge:'#2b6d94'}, hi:{line:'#e0655a',badge:'#a84437'} };

// ---------- 统一图表视觉（哑光面板底） ----------
const AX_LABEL = { fontFamily:FONT, fontSize:11, color:'#8b98a5' };
const AX_LINE = { lineStyle:{ color:'#2a3441' } };
const SPLIT_LINE = { lineStyle:{ color:'#232c37' } };
const LEGEND = { top:6, itemWidth:14, itemHeight:8, itemGap:18,
  textStyle:{ fontFamily:FONT, fontSize:12, color:'#aab6c2' }, inactiveColor:'#4a5569',
  pageIconColor:'#8b98a5', pageIconInactiveColor:'#3a4659', pageTextStyle:{ color:'#8b98a5' } };
function tip(extra){
  return Object.assign({ backgroundColor:'#1a222e', borderColor:'#2a3441', borderWidth:1,
    padding:[8,12], textStyle:{ fontFamily:FONT, fontSize:12, color:'#e8edf2' },
    extraCssText:'box-shadow:0 4px 12px rgba(0,0,0,.4);border-radius:6px;' }, extra||{});
}

// ---------- 数值格式 ----------
function fmtMoney(v){
  if(v==null) return '-';
  const a=Math.abs(v);
  if(a>=1e8) return (v/1e8).toFixed(2)+'亿';
  if(a>=1e4) return (v/1e4).toFixed(0)+'万';
  return String(v);
}
function fmtPct(v, d=1){ return v==null?'-':(v*100).toFixed(d)+'%'; }

// ---------- 各报表 -> ECharts option ----------
function barMonthly(d, columns){
  const rows=d.data||[];
  const x=rows.map(r=>r.year_month);
  const series=[
    {name:'新增', type:'bar', data:rows.map(r=>r.new_notional/1e8)},
    {name:'了结', type:'bar', data:rows.map(r=>-Math.abs(r.settled_notional)/1e8)},
    {name:'存续', type:'line', yAxisIndex:0, data:rows.map(r=>r.outstanding_notional/1e8),
     itemStyle:{color:C.cyan}, lineStyle:{width:2}},
  ];
  return baseOpt({
    grid:{left:60,right:24,top:56,bottom:36},
    legend:LEGEND,
    xAxis:{type:'category',data:x,axisLabel:AX_LABEL,axisLine:AX_LINE,axisTick:{show:false}},
    yAxis:{type:'value',name:'亿元',nameTextStyle:{fontFamily:FONT,fontSize:11,color:'#6b7885'},axisLabel:AX_LABEL,splitLine:SPLIT_LINE},
    tooltip:tip({trigger:'axis',valueFormatter:v=>v+' 亿'}),
    series
  });
}
function lineYield(d){
  const rows=d.data||[];
  return baseOpt({
    grid:{left:64,right:24,top:56,bottom:36},
    legend:LEGEND,
    xAxis:{type:'category',data:rows.map(r=>r.date),axisLabel:AX_LABEL,axisLine:AX_LINE,axisTick:{show:false}},
    yAxis:{type:'value',name:'收益率',nameTextStyle:{fontFamily:FONT,fontSize:11,color:'#6b7885'},axisLabel:Object.assign({formatter:v=>(v*100).toFixed(0)+'%'},AX_LABEL),splitLine:SPLIT_LINE},
    tooltip:tip({trigger:'axis',valueFormatter:v=>v==null?'-':(v*100).toFixed(2)+'%'}),
    series:[{name:'累计收益率',type:'line',showSymbol:false,
      data:rows.map(r=>r.yield_rate),itemStyle:{color:C.cyan},lineStyle:{width:2},
      areaStyle:{color:new echarts.graphic.LinearGradient(0,0,0,1,[
        {offset:0,color:'rgba(42,167,155,.14)'},{offset:1,color:'rgba(42,167,155,0)'}])}}]
  });
}
function linePnl(d){
  const rows=d.data||[];
  return baseOpt({
    grid:{left:64,right:24,top:56,bottom:36},
    legend:LEGEND,
    xAxis:{type:'category',data:rows.map(r=>r.date),axisLabel:AX_LABEL,axisLine:AX_LINE,axisTick:{show:false}},
    yAxis:{type:'value',name:'盈亏',nameTextStyle:{fontFamily:FONT,fontSize:11,color:'#6b7885'},axisLabel:Object.assign({formatter:v=>fmtMoney(v)},AX_LABEL),splitLine:SPLIT_LINE},
    tooltip:tip({trigger:'axis',valueFormatter:v=>fmtMoney(v)}),
    series:[
      {name:'Quote口径',type:'line',showSymbol:false,data:rows.map(r=>r.quote_pnl),itemStyle:{color:C.cyan},lineStyle:{width:2}},
      {name:'Hedge口径',type:'line',showSymbol:false,data:rows.map(r=>r.hedge_pnl),itemStyle:{color:C.amber},lineStyle:{width:1.6}}
    ]
  });
}
function maxDrawdown(rows){
  let peak=null, peakDate='', result={amount:0,start:'',end:'',value:null};
  rows.forEach(r=>{
    const value=Number(r.quote_pnl);
    if(!Number.isFinite(value)) return;
    if(peak===null||value>peak){ peak=value; peakDate=r.date; return; }
    const amount=peak-value;
    if(amount>result.amount) result={amount,start:peakDate,end:r.date,value};
  });
  return result;
}
const SCENARIO_COLORS=[C.amber,C.purple,C.blue,C.up];
function scenarioKey(page,id,suffix){
  const n=Number(id);
  return `p${page}.scenario.${n===1?'':n+'.'}${suffix}`;
}
function readScenario(page,id){
  const item=document.querySelector(`.scenario-panel[data-page="${page}"] .scenario-item[data-scenario="${id}"]`);
  if(!item) return null;
  const panel=item.closest('.scenario-panel');
  return {
    id:Number(id),item,panel,
    active:item.querySelector('.scenario-active').value==='1',
    name:item.querySelector('.scenario-name').value.trim(),
    points:[{
      date:panel.querySelector('.scenario-anchor-date').value,
      pnl:item.querySelector('.scenario-anchor-pnl').value,
    },...[1,2,3].map(i=>({
      date:panel.querySelector(`[data-key="p${page}.scenario.dates.${i}"]`).value,
      pnl:item.querySelector(`[data-key="${scenarioKey(page,id,i+'.pnl')}"]`).value,
    }))],
  };
}
function scenarioIds(page){
  return [...document.querySelectorAll(`.scenario-panel[data-page="${page}"] .scenario-item`)]
    .map(item=>Number(item.dataset.scenario));
}
function scenarioValidation(points,lastDate){
  if(points.some(p=>!p.date||p.pnl==='')) return '请填写实际终点及三个虚拟节点的日期和累计盈亏。';
  if(points.some(p=>!/^\d{4}-\d{2}-\d{2}$/.test(p.date))) return '情景节点日期格式无效。';
  if(points.some(p=>!Number.isFinite(Number(p.pnl)))) return '累计盈亏必须是有效数字。';
  if(lastDate&&points[0].date!==lastDate) return '实际终点日期与当前曲线不一致。';
  if(points.slice(1).some((p,i)=>p.date<=points[i].date))
    return `三个虚拟节点日期必须依次递增，并晚于实际曲线末日 ${lastDate}。`;
  return '';
}
function scenarioError(page,id,message){
  const el=document.getElementById(`scenario-error-${page}-${id}`);
  if(el) el.textContent=message;
}
function activeScenarios(page,rows){
  if(!rows.length) return [];
  const last=rows[rows.length-1];
  return scenarioIds(page).map(id=>readScenario(page,id))
    .filter(config=>config?.active&&!scenarioValidation(config.points,last.date))
    .map(config=>({name:config.name||`横盘情景${config.id}`,
      points:config.points.map(p=>({date:p.date,value:Number(p.pnl)*1e8}))}));
}
function applyScenario(page,id=1){
  const slide=SLIDES.find(s=>s.page===page);
  const rows=(ranged(DATA['6001']?.[slide?.chart_source?.report],rangeOf(page))?.data)||[];
  const config=readScenario(page,id);
  if(!config||!rows.length){ scenarioError(page,id,'当前区间暂无实际曲线数据。'); return; }
  const message=scenarioValidation(config.points,rows[rows.length-1].date);
  if(message){ scenarioError(page,id,message); return; }
  config.item.querySelector('.scenario-active').value='1';
  scenarioError(page,id,'');
  renderSlide(slide);
  markDirty();
}
function clearScenario(page,id=1){
  const config=readScenario(page,id);
  if(!config) return;
  config.points.forEach((_,i)=>{
    config.item.querySelector(`[data-key="${scenarioKey(page,id,`${i+1}.pnl`)}"]`).value='';
  });
  config.item.querySelector('.scenario-active').value='0';
  scenarioError(page,id,'');
  const slide=SLIDES.find(s=>s.page===page);
  if(slide) renderSlide(slide);
  markDirty();
}
function createScenarioItem(page,id,source){
  const clone=source.cloneNode(true);
  clone.dataset.scenario=String(id);
  clone.querySelectorAll('[data-key]').forEach(el=>{
    const prefix=`p${page}.scenario.`;
    el.dataset.key=`p${page}.scenario.${id}.${el.dataset.key.slice(prefix.length)}`;
  });
  clone.querySelector('.scenario-name').value=`横盘情景${id}`;
  clone.querySelector('.scenario-active').value='1';
  clone.querySelector('.scenario-error').id=`scenario-error-${page}-${id}`;
  clone.querySelector('.scenario-remove').hidden=false;
  clone.querySelector('.scenario-add')?.remove();
  return clone;
}
function addScenario(page){
  const list=document.querySelector(`.scenario-panel[data-page="${page}"] .scenario-list`);
  const source=list?.querySelector('.scenario-item');
  if(!list||!source) return;
  const id=Math.max(0,...scenarioIds(page))+1;
  const item=createScenarioItem(page,id,source);
  list.appendChild(item);
  bindScenarioItem(item,page);
  const slide=SLIDES.find(s=>s.page===page);
  if(slide) renderSlide(slide);
  markDirty();
}
function removeScenario(page,id){
  if(Number(id)===1) return;
  const config=readScenario(page,id);
  if(!config) return;
  config.item.remove();
  const slide=SLIDES.find(s=>s.page===page);
  if(slide) renderSlide(slide);
  markDirty();
}
function restoreScenarioItems(){
  SLIDES.filter(s=>s.chart_source?.report==='invest_otc_pnl_quote').forEach(slide=>{
    const page=slide.page;
    const list=document.querySelector(`.scenario-panel[data-page="${page}"] .scenario-list`);
    const source=list?.querySelector('.scenario-item');
    if(!list||!source) return;
    const ids=new Set();
    Object.keys(BOOT.view||{}).forEach(key=>{
      const match=key.match(new RegExp(`^p${page}\\.scenario\\.(\\d+)\\.name$`));
      if(match&&Number(match[1])>1) ids.add(Number(match[1]));
    });
    [...ids].sort((a,b)=>a-b).forEach(id=>{
      if(!document.querySelector(`.scenario-panel[data-page="${page}"] .scenario-item[data-scenario="${id}"]`))
        list.appendChild(createScenarioItem(page,id,source));
    });
  });
}
function bindScenarioItem(item,page){
  const id=Number(item.dataset.scenario);
  item.querySelectorAll('input:not([type="hidden"])').forEach(input=>{
    input.addEventListener('change',()=>{
      if(readScenario(page,id)?.active) applyScenario(page,id);
      else markDirty();
    });
  });
}
function bindScenarioDates(panel,page){
  panel.querySelectorAll('.scenario-dates input').forEach(input=>{
    input.addEventListener('change',()=>{
      const active=scenarioIds(page).filter(id=>readScenario(page,id)?.active);
      if(active.length) active.forEach(id=>applyScenario(page,id));
      else markDirty();
    });
  });
}
function lineInvestPnl(d,slide){
  const rows=d.data||[];
  const last=rows.at(-1);
  const anchorDate=document.getElementById(`scenario-anchor-${slide?.page}`);
  if(anchorDate) anchorDate.value=last?.date||'';
  if(slide){
    const anchorPnl=last?.quote_pnl==null?'':Number((last.quote_pnl/1e8).toFixed(2));
    document.querySelectorAll(`.scenario-panel[data-page="${slide.page}"] .scenario-anchor-pnl`)
      .forEach(input=>{
        if(!input.dataset.anchorInitialized&&input.value==='') input.value=anchorPnl;
        else if(input.value===input.dataset.anchorDefault) input.value=anchorPnl;
        input.dataset.anchorInitialized='1';
        input.dataset.anchorDefault=String(anchorPnl);
      });
  }
  const drawdown=maxDrawdown(rows);
  const scenarios=activeScenarios(slide?.page,rows);
  const series={name:'投资累计浮动盈亏',type:'line',showSymbol:false,
    data:rows.map(r=>[r.date,r.quote_pnl]),itemStyle:{color:C.cyan},lineStyle:{width:2},
    areaStyle:{color:new echarts.graphic.LinearGradient(0,0,0,1,[
      {offset:0,color:'rgba(42,167,155,.14)'},{offset:1,color:'rgba(42,167,155,0)'}])},
    markLine:{silent:true,symbol:'none',label:{show:false},data:[{yAxis:0,lineStyle:{color:'#4a5569',type:'dashed',width:1}}]}};
  if(drawdown.amount>0){
    series.markArea={silent:true,itemStyle:{color:'rgba(224,101,90,.08)'},
      data:[[{xAxis:drawdown.start},{xAxis:drawdown.end}]]};
    series.markPoint={symbol:'circle',symbolSize:7,itemStyle:{color:C.up},
      label:{show:true,position:'left',fontFamily:FONT,fontSize:10,color:'#e88b80',
        formatter:`最大回撤 ${fmtMoney(drawdown.amount)}`},
      data:[{xAxis:drawdown.end,yAxis:drawdown.value}]};
  }
  const allSeries=[series];
  const endpointGroups=[];
  scenarios.forEach(scenario=>{
    const value=scenario.points.at(-1).value;
    const group=endpointGroups.find(item=>Math.abs(item.value-value)<0.35e8);
    if(group) group.items.push(scenario);
    else endpointGroups.push({value,items:[scenario]});
  });
  const endpointOffsets=new Map();
  endpointGroups.forEach(group=>{
    group.items.sort((a,b)=>a.points.at(-1).value-b.points.at(-1).value);
    group.items.forEach((scenario,index)=>{
      endpointOffsets.set(scenario,(index-(group.items.length-1)/2)*26);
    });
  });
  scenarios.forEach(scenario=>{
    const color=SCENARIO_COLORS[(allSeries.length-1)%SCENARIO_COLORS.length];
    const endpoint=scenario.points.at(-1);
    const offset=endpointOffsets.get(scenario);
    allSeries.push({name:scenario.name,type:'line',showSymbol:true,symbol:'circle',symbolSize:5,
      data:scenario.points.map(p=>[p.date,p.value]),connectNulls:false,
      itemStyle:{color},lineStyle:{width:2,type:'dashed'},
      markPoint:{symbol:'circle',symbolSize:7,itemStyle:{color,borderColor:'#151c26',borderWidth:2},
        label:{show:true,position:'right',distance:10,offset:[0,offset],formatter:()=>fmtMoney(endpoint.value),
          fontFamily:FONT,fontSize:11,fontWeight:'bold',color:'#101722',backgroundColor:color,
          padding:[5,8],borderRadius:4},
        labelLine:{show:offset!==0,length:6,lineStyle:{color,width:1}},
        labelLayout:{hideOverlap:false},
        data:[{coord:[endpoint.date,endpoint.value],value:endpoint.value}]}});
  });
  const lastDate=scenarios[0]?.points.at(-1)?.date;
  const xMax=lastDate?new Date(lastDate+'T00:00:00Z').getTime():null;
  return baseOpt({
    grid:{left:72,right:96,top:56,bottom:36},
    legend:LEGEND,
    xAxis:{type:'time',...(xMax?{max:xMax}:{}),
      axisLabel:Object.assign({},AX_LABEL,{showMaxLabel:true,alignMaxLabel:'right',
        formatter:value=>{
          const text=echarts.time.format(value,'{yyyy}-{MM}-{dd}',false);
          return value===xMax?`{last|${text}}`:text;
        },
        rich:{last:{fontFamily:FONT,fontSize:11,fontWeight:'bold',color:'#f3bd55',
          backgroundColor:'rgba(217,164,65,.14)',padding:[2,4],borderRadius:3}}}),
      axisLine:AX_LINE,axisTick:{show:false}},
    yAxis:{type:'value',position:'left',nameLocation:'end',nameGap:12,name:'累计绝对盈亏',
      nameTextStyle:{fontFamily:FONT,fontSize:11,color:'#6b7885'},
      axisLabel:Object.assign({formatter:v=>fmtMoney(v)},AX_LABEL),splitLine:SPLIT_LINE},
    tooltip:tip({trigger:'axis',valueFormatter:v=>fmtMoney(v)}),
    series:allSeries
  });
}
function factorBar(d){
  const row=(d.data||[])[0]||{};
  const items=Object.entries(row).map(([k,v])=>({name:(d.columns||{})[k]||k,value:v}));
  return baseOpt({
    grid:{left:110,right:48,top:20,bottom:30},
    xAxis:{type:'value',axisLabel:Object.assign({formatter:v=>fmtMoney(v)},AX_LABEL),splitLine:SPLIT_LINE},
    yAxis:{type:'category',data:items.map(i=>i.name).reverse(),axisLabel:Object.assign({},AX_LABEL,{fontSize:12,color:'#cdd6df'}),axisLine:AX_LINE,axisTick:{show:false}},
    tooltip:tip({trigger:'axis',valueFormatter:v=>fmtMoney(v)}),
    series:[{type:'bar',barMaxWidth:18,
      data:items.map(i=>({value:i.value,itemStyle:{color:i.value>=0?C.up:C.down,
        borderRadius:i.value>=0?[0,2,2,0]:[2,0,0,2]}})).reverse(),
      label:{show:true,position:'right',formatter:p=>fmtMoney(p.value),fontFamily:FONT,fontSize:11,color:'#aab6c2'}}]
  });
}
// 周期标签顺序固定 5 / 10 / 20（按数字升序，不依赖数据列顺序）
function periodKeys(keys){
  return keys.slice().sort((a,b)=>{
    const na=parseInt(String(a).replace(/\D/g,''),10), nb=parseInt(String(b).replace(/\D/g,''),10);
    return (Number.isNaN(na)?1e9:na)-(Number.isNaN(nb)?1e9:nb);
  });
}
function periodLabel(k){
  const n=String(k).replace(/\D/g,'');
  return n?n+'日':k;
}
function quantile(sorted,p){
  if(!sorted.length) return null;
  const i=(sorted.length-1)*p, lo=Math.floor(i), hi=Math.ceil(i);
  return sorted[lo]+(sorted[hi]-sorted[lo])*(i-lo);
}
// 加权基差日柱状图：仅画 weighted_basis 一列，正值红、负值绿
function barWeightedBasis(d){
  const rows=d.data||[];
  const vals=rows.map(r=>r.weighted_basis||0);
  // 区间内加权基差分位线（5% / 50% / 95%），样式与波动率页一致
  const sorted=vals.filter(v=>typeof v==='number'&&Number.isFinite(v)).sort((a,b)=>a-b);
  const p5=quantile(sorted,0.05), p50=quantile(sorted,0.5), p95=quantile(sorted,0.95);
  const pct=v=>(v*100).toFixed(1);
  const badge=(color)=>({show:true,position:'insideEndTop',fontFamily:FONT,
    fontSize:10,fontWeight:'bold',color:'#fff',backgroundColor:color,
    borderRadius:11,padding:[4,7,4,7],formatter:p=>pct(p.value)});
  const line=(color)=>({color,type:'dashed',width:1.5});
  const ser={name:'加权基差',type:'bar',data:vals,barMaxWidth:12,
    itemStyle:{color:'rgba(111,179,220,.35)',borderColor:'rgba(111,179,220,.6)',borderWidth:1}};
  if(sorted.length) ser.markLine={silent:true,symbol:'none',animation:false,
    data:[
      {name:'5%分位',yAxis:p5,lineStyle:line(QL.lo.line),label:badge(QL.lo.badge)},
      {name:'50%分位',yAxis:p50,lineStyle:line(QL.mid.line),label:badge(QL.mid.badge)},
      {name:'95%分位',yAxis:p95,lineStyle:line(QL.hi.line),label:badge(QL.hi.badge)},
    ]};
  return baseOpt({
    grid:{left:60,right:24,top:36,bottom:48},
    xAxis:{type:'category',data:rows.map(r=>r.trade_date),axisLabel:Object.assign({},AX_LABEL,{fontSize:10}),
      axisLine:AX_LINE,axisTick:{show:false}},
    yAxis:{type:'value',axisLabel:Object.assign({formatter:v=>(v*100).toFixed(0)+'%'},AX_LABEL),
      splitLine:{show:false}},
    tooltip:tip({trigger:'axis',valueFormatter:v=>v==null?'-':(v*100).toFixed(2)+'%'}),
    series:[ser]
  });
}
function lines6002(d,withQuantiles){
  const rows=d.data||[];
  const cols=d.columns||{};
  const keys=periodKeys(Object.keys(cols).filter(k=>k!=='trade_date').slice(0,6));
  // 波动率页：5/10/20 日曲线同色系由浅到深（浅灰→深灰→黑），线宽由细到粗；其他页保留彩色
  const palette=withQuantiles?['#66788a','#9fb0bf','#e6ecf1']:[C.blue,C.amber,C.purple,C.down,C.cyan,'#c76a8a'];
  const widths=withQuantiles?[1.6,2.2,3]:[1.8,1.8,1.8,1.8,1.8,1.8];
  // 分位横虚线：仅 20 日周期，取区间内 5% / 50% / 95% 分位
  const qi=keys.findIndex(k=>String(k).replace(/\D/g,'')==='20');
  let mark20=null;
  if(qi>=0){
    const vals=rows.map(r=>r[keys[qi]]).filter(v=>typeof v==='number'&&Number.isFinite(v)).sort((a,b)=>a-b);
    mark20={p5:quantile(vals,0.05),p50:quantile(vals,0.5),p95:quantile(vals,0.95)};
  }
  return baseOpt({
    grid:{left:60,right:24,top:56,bottom:36},
    legend:Object.assign({type:'scroll'},LEGEND),
    xAxis:{type:'category',data:rows.map(r=>r.trade_date),axisLabel:AX_LABEL,axisLine:AX_LINE,axisTick:{show:false}},
    yAxis:{type:'value',axisLabel:Object.assign({formatter:v=>(v*100).toFixed(0)+'%'},AX_LABEL),
      splitLine:withQuantiles?{show:false}:SPLIT_LINE},
    tooltip:tip({trigger:'axis',valueFormatter:v=>v==null?'-':(v*100).toFixed(2)+'%'}),
    series:keys.map((k,i)=>{
      const color=palette[i%palette.length];
      const ser={name:periodLabel(k),type:'line',showSymbol:false,
        data:rows.map(r=>r[k]),itemStyle:{color},lineStyle:{width:widths[i%widths.length]}};
      if(withQuantiles && i===qi && mark20){
        const pct=v=>(v*100).toFixed(1);
        // 实底圆圈徽章：数字居中，背景色随分位线
        const badge=(color)=>({show:true,position:'insideEndTop',fontFamily:FONT,
          fontSize:10,fontWeight:'bold',color:'#fff',backgroundColor:color,
          borderRadius:11,padding:[4,7,4,7],formatter:p=>pct(p.value)});
        const line=(color)=>({color,type:'dashed',width:1.5});
        ser.markLine={silent:true,symbol:'none',animation:false,
          data:[
            {name:'5%分位',yAxis:mark20.p5,lineStyle:line(QL.lo.line),label:badge(QL.lo.badge)},
            {name:'50%分位',yAxis:mark20.p50,lineStyle:line(QL.mid.line),label:badge(QL.mid.badge)},
            {name:'95%分位',yAxis:mark20.p95,lineStyle:line(QL.hi.line),label:badge(QL.hi.badge)},
          ]};
      }
      return ser;
    })
  });
}
// ---------- 日终希腊字母表（导入交易日报 PDF 第一页） ----------
function greeksTables(d){
  const fmt=(v,f)=>{
    if(v==null) return '-';
    let s;
    if(f==='pct1') s=(v*100).toFixed(1)+'%';
    else if(f==='num1') s=v.toFixed(1).replace(/\B(?=(\d{3})+(?!\d))/g,',');
    else if(f==='int') s=Math.round(v).toLocaleString('en-US');
    else s=String(v);
    const neg=typeof v==='number'&&v<0;
    return `<span style="color:${neg?C.up:'#dce3ea'}">${s}</span>`;
  };
  const cols=d.columns||[];
  const valCols=cols.filter(c=>c.key!=='code');
  const head='<thead><tr><th rowspan="2" style="text-align:left">标的</th>'+
    (d.groups||[]).map(g=>`<th colspan="${g.span}" style="text-align:center">${g.label}</th>`).join('')+'</tr>'+
    '<tr>'+valCols.map(c=>`<th style="text-align:right">${c.label}</th>`).join('')+'</tr></thead>';
  const body=(d.rows||[]).map(r=>'<tr>'+
    `<td style="text-align:left">${r.code}</td>`+
    valCols.map(c=>`<td style="text-align:right">${fmt(r[c.key],c.format)}</td>`).join('')+'</tr>').join('');
  return {_html:`<div class="gk-wrap">
    <div class="gk-title">${d.title||''}</div>
    <table class="gk-table">${head}<tbody>${body}</tbody></table>
    <div class="gk-sub">${d.subtitle||''}</div>
  </div>`};
}
function summaryTable(d){
  const s=d.summary;
  if(!s||!s.rows) return baseOpt({});
  const head=s.header_names||s.headers;
  const html=`<div style="padding:18px;font-family:${FONT};font-size:13px;overflow:auto;height:100%;color:#cdd6df">
    <table style="width:100%;border-collapse:collapse">
    <thead><tr><th style="text-align:left;padding:8px;border-bottom:2px solid ${C.accent};color:${C.accent}"></th>
    ${head.map(h=>`<th style="padding:8px;border-bottom:2px solid ${C.accent};color:${C.accent}">${h}</th>`).join('')}</tr></thead>
    <tbody>${s.rows.map(r=>`<tr><td style="padding:7px 8px;border-bottom:1px solid #2a3441;font-weight:500;color:#e8edf2">${r.label}</td>
      ${r.values.map(v=>`<td style="padding:7px 8px;border-bottom:1px solid #2a3441;color:#cdd6df">${v}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>`;
  return {_html:html};
}
function baseOpt(o){
  return Object.assign({backgroundColor:'transparent',textStyle:{fontFamily:FONT},animation:false},o);
}

// ---------- 对冲端名义本金：红柱新增(上) / 绿柱了结(下) / 右轴折线存续 ----------
function barNotional(d){
  const rows=d.data||[];
  const x=rows.map(r=>r.year_month);
  const yi=v=>(v||0)/1e8;
  const add=rows.map(r=>yi(r.new_notional));
  const settle=rows.map(r=>-Math.abs(yi(r.settled_notional)));
  const out=rows.map(r=>yi(r.outstanding_notional));
  // 双轴共零轴：让两轴的 0 落在同一水平位置
  const lMax=Math.max(1e-9,...add)*1.12;          // 左轴上限（新增）
  const lMin=Math.min(-1e-9,...settle)*1.12;      // 左轴下限（了结，负）
  const zeroFrac=-lMin/(lMax-lMin);               // 0 在轴上的相对高度（自底部）
  const rMax=Math.max(1e-9,...out)*1.12;          // 右轴上限（存续）
  const rMin=zeroFrac>=1?0:-zeroFrac*rMax/(1-zeroFrac); // 右轴下限，使 0 同高
  const series=[
    {name:'每月新增',type:'bar',data:rows.map(r=>yi(r.new_notional)),barMaxWidth:30,barGap:'-100%',
     itemStyle:{color:C.up,borderRadius:[2,2,0,0]},
     label:{show:true,position:'top',fontSize:10,fontFamily:FONT,color:'#e88b80',formatter:p=>p.value.toFixed(1)}},
    {name:'了结',type:'bar',data:rows.map(r=>-Math.abs(yi(r.settled_notional))),barMaxWidth:30,
     itemStyle:{color:C.down,borderRadius:[0,0,2,2]},
     label:{show:true,position:'bottom',fontSize:10,fontFamily:FONT,color:'#6cc49a',formatter:p=>Math.abs(p.value).toFixed(1)}},
    {name:'存续名义本金',type:'line',yAxisIndex:1,data:rows.map(r=>yi(r.outstanding_notional)),
     smooth:false,symbol:'circle',symbolSize:6,z:5,
     itemStyle:{color:'#151c26',borderColor:'#9fc6e0',borderWidth:1.5},
     lineStyle:{width:2,color:'#6fb3dc'},
     label:{show:true,position:'top',fontSize:10,fontFamily:FONT,color:'#9fc6e0',formatter:p=>p.value.toFixed(1)}},
  ];
  return baseOpt({
    grid:{left:66,right:72,top:66,bottom:52},
    legend:Object.assign({top:4},LEGEND),
    tooltip:tip({trigger:'axis',axisPointer:{type:'shadow',shadowStyle:{color:'rgba(232,237,242,.04)'}},
      valueFormatter:v=>(v==null?'-':Math.abs(v).toFixed(2)+' 亿')}),
    xAxis:{type:'category',data:x,boundaryGap:true,axisTick:{show:false},
      axisLine:{show:false},axisLabel:Object.assign({},AX_LABEL,{margin:12})},
    yAxis:[
      {type:'value',name:'新增 / 了结（亿元）',min:lMin,max:lMax,splitNumber:5,
       nameTextStyle:{fontFamily:FONT,fontSize:11,color:'#6b7885',padding:[0,0,6,0]},
       axisLabel:Object.assign({formatter:v=>Math.round(v)},AX_LABEL),axisLine:{show:false},axisTick:{show:false},
       splitLine:{show:false}},
      {type:'value',name:'存续（亿元）',min:rMin,max:rMax,splitNumber:5,
       nameTextStyle:{fontFamily:FONT,fontSize:11,color:'#6b7885',padding:[0,0,6,0]},
       axisLabel:Object.assign({formatter:v=>Math.round(v)},AX_LABEL),axisLine:{show:false},axisTick:{show:false},
       splitLine:{show:false}},
    ],
    series
  });
}

// ---------- 自然日区间过滤（月报按与所选日期重叠的月份计入） ----------
const RANGES={};
function rangeOf(page){ return RANGES[page]||(RANGES[page]={start:'',end:''}); }
function rowDate(r){ return String(r.trade_date||r.date||r.as_of||''); }
function rowMonth(r){ return String(r.year_month||rowDate(r)||'').slice(0,7); }
function monthEnd(month){
  const [y,m]=month.split('-').map(Number);
  return new Date(Date.UTC(y,m,0)).getUTCDate();
}
function inRange(r,range){
  const day=rowDate(r);
  if(/^\d{4}-\d{2}-\d{2}$/.test(day)){
    if(range.start && day<range.start) return false;
    if(range.end   && day>range.end)   return false;
    return true;
  }
  const month=rowMonth(r);
  if(/^\d{4}-\d{2}$/.test(month)){
    const start=range.start?range.start.slice(0,7):'';
    const end=range.end?range.end.slice(0,7):'';
    if(start && month<start) return false;
    if(end   && month>end)   return false;
    return true;
  }
  return true;
}
function ranged(d,range){
  if(!d||!Array.isArray(d.data)) return d;
  return Object.assign({},d,{data:d.data.filter(r=>inRange(r,range))});
}
function dataBounds(){
  let firstDay=null,lastDay=null,firstMonth=null,lastMonth=null;
  const boundsFor=(r)=>{
    const day=rowDate(r);
    if(/^\d{4}-\d{2}-\d{2}$/.test(day)) return {day};
    const month=rowMonth(r);
    if(/^\d{4}-\d{2}$/.test(month)) return {month};
    return null;
  };
  const fixedStartReports=new Set(SLIDES.filter(s=>s.chart_source?.range_start)
    .map(s=>s.chart_source.report));
  Object.values(DATA).forEach(site=>Object.entries(site||{}).forEach(([key,d])=>{
    if(fixedStartReports.has(key)) return;
    (d&&d.data||[]).forEach(r=>{
      const b=boundsFor(r); if(!b)return;
      if(b.day){ if(!firstDay||b.day<firstDay)firstDay=b.day; if(!lastDay||b.day>lastDay)lastDay=b.day; }
      if(b.month){ if(!firstMonth||b.month<firstMonth)firstMonth=b.month; if(!lastMonth||b.month>lastMonth)lastMonth=b.month; }
    });
  }));
  const dataHi=lastDay||(lastMonth&&lastMonth+'-'+String(monthEnd(lastMonth)).padStart(2,'0'))||BOOT.period.end;
  return {lo:firstDay||(firstMonth&&firstMonth+'-01')||BOOT.period.start,
    hi:dataHi>BOOT.period.cutoff?dataHi:BOOT.period.cutoff};
}

// ---------- 根据页面类型选图表 ----------
function chartOptionFor(slide){
  const site=slide.chart_source?.site;
  const src=slide.chart_source||{};
  const range=rangeOf(slide.page);
  let d;
  if(site==='6001'){
    let key=src.report;
    const map={'月度名义本金趋势':'monthly_notional','月度产品数量统计':'monthly_product_count',
      '月度保证金统计':'monthly_margin','绝对盈亏分析':'pnl_analysis','因子分解':'hedge_factor',
      '投资累计占资收益率':'daily_capital_yield','名义本金收益率分析':'yield_rate_analysis'};
    key=map[key]||key;
    d=ranged(DATA['6001'][key],range);
    if(!d) return null;
    if(key==='greeks_daily') return greeksTables(d);
    if(key.startsWith('monthly_notional')) return barNotional(d);
    if(key==='monthly_notional'||key==='monthly_product_count'||key==='monthly_margin'){
      const rows=d.data||[]; const k=Object.keys(d.columns||{}).filter(x=>x!=='year_month');
      return baseOpt({grid:{left:60,right:24,top:56,bottom:36},legend:LEGEND,
        xAxis:{type:'category',data:rows.map(r=>r.year_month),axisLabel:AX_LABEL,axisLine:AX_LINE,axisTick:{show:false}},
        yAxis:{type:'value',axisLabel:AX_LABEL,splitLine:SPLIT_LINE},
        tooltip:tip({trigger:'axis'}),
        series:k.map((kk,i)=>({name:d.columns[kk],type:i===k.length-1?'line':'bar',
          data:rows.map(r=>r[kk]),itemStyle:{color:[C.blue,C.up,C.cyan][i%3]},lineStyle:{width:2}}))});
    }
    if(key==='hedge_factor') return factorBar(d);
    if(key==='invest_otc_pnl_quote') return lineInvestPnl(d,slide);
    if(key==='pnl_analysis'||key==='yield_rate_analysis') return linePnl(d);
    if(key==='daily_capital_yield') return lineYield(d);
    return null;
  }
  if(site==='6002'){
    const name=src.report||'';
    const code=(src.param||'').match(/=(\d{6})/)?.[1] ||
      (name.includes('300')?'000300':name.includes('1000')?'000852':'000905');
    let key='basis_implied';
    if(name.includes('volatility_hv')) key='volatility_hv';
    else if(name.includes('skew')) key='volatility_skew';
    else if(name.includes('correlation')) key='basis_correlation';
    d=ranged(DATA['6002'][`${key}__${code}`],range);
    if(!d||!(d.data||[]).length){ // fallback 找任意同 key
      const hit=Object.keys(DATA['6002']).find(k=>k.startsWith(key+'__')&&(DATA['6002'][k].data||[]).some(r=>inRange(r,range)));
      d=hit?ranged(DATA['6002'][hit],range):null;
    }
    if(!d) return null;
    if(name.trim()==='basis_implied') return barWeightedBasis(d);
    return lines6002(d,!!slide.stats);
  }
  return null;
}

// ---------- 恢复观点 ----------
function elValue(el){ return el.tagName==='INPUT'?el.value:el.innerText.trim(); }
function setElValue(el,v){
  if(el.tagName==='INPUT'){
    if(el.type==='date' && /^\d{4}-\d{2}$/.test(v)){
      v=el.classList.contains('pr-end')?v+'-'+String(monthEnd(v)).padStart(2,'0'):v+'-01';
    }
    el.value=v;
  } else el.textContent=v;
}
function restoreView(){
  document.querySelectorAll('.scenario-panel').forEach(panel=>{
    const page=panel.dataset.page;
    [1,2,3].forEach(i=>{
      const oldKey=`p${page}.scenario.${i}.date`,newKey=`p${page}.scenario.dates.${i}`;
      if(BOOT.view?.[oldKey]!=null&&BOOT.view?.[newKey]==null) BOOT.view[newKey]=BOOT.view[oldKey];
    });
  });
  document.querySelectorAll('[data-key]').forEach(el=>{
    const v=BOOT.view?.[el.dataset.key];
    if(v!=null) setElValue(el,v);
  });
  // 标题以模板为准纠正（防止旧页面把过期标题写回 view）
  SLIDES.forEach(s=>{
    const el=document.querySelector(`[data-key="p${s.page}.title"]`);
    if(el && el.innerText.trim()!==s.title) el.textContent=s.title;
  });
  // 兼容旧版洞察：pX.insight -> pX.insight.1；pX.{1,2,3}.text -> pX.insight.{1,2,3}
  document.querySelectorAll('[data-key^="p"][data-key*=".insight."]').forEach(el=>{
    if(elValue(el)) return;
    const key=el.dataset.key;
    const n=key.split('.').pop();
    const page=key.split('.')[0].slice(1);
    const oldKeys=[];
    if(['1','2','3'].includes(n)) oldKeys.push(`p${page}.${n}.text`);
    if(n==='1') oldKeys.push(`p${page}.insight`);
    for(const oldKey of oldKeys){
      const old=BOOT.view?.[oldKey];
      if(old){ setElValue(el,old); break; }
    }
  });
}
function collectView(){
  const o={};
  document.querySelectorAll('[data-key]').forEach(el=>{ o[el.dataset.key]=elValue(el); });
  return o;
}
// 标记空洞察：屏幕显示占位灰号，导出时整条隐藏
function refreshInsight(el){
  const empty=el.innerText.trim()==='';
  el.classList.toggle('is-empty',empty);
  const item=el.closest('.insight-item');
  if(item) item.classList.toggle('is-empty',empty);
  const card=el.closest('.insight-card');
  if(card) card.classList.toggle('all-empty',[...card.querySelectorAll('.insight-text')].every(t=>t.innerText.trim()===''));
}
let saveTimer=null, statusEl;
function markDirty(){
  if(!statusEl) return;
  statusEl.textContent='未保存…'; statusEl.classList.add('dirty');
  clearTimeout(saveTimer); saveTimer=setTimeout(saveNow,800);
}
function saveNow(){
  fetch('/api/view/'+WEEK,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(collectView())}).then(r=>r.json()).then(()=>{
    if(statusEl){statusEl.textContent='✓ 已自动保存';statusEl.classList.remove('dirty');}
  });
}

async function importDailyReport(input){
  const file=input.files&&input.files[0];
  if(!file) return;
  const week=input.dataset.week||WEEK;
  if(statusEl){ statusEl.textContent='正在导入交易日报…'; statusEl.classList.add('dirty'); }
  const fd=new FormData(); fd.append('file',file);
  try{
    const r=await fetch('/api/import/daily/'+encodeURIComponent(week),{method:'POST',body:fd});
    const j=await r.json();
    if(!r.ok||!j.ok) throw new Error(j.error||'导入失败');
    DATA['6001']=DATA['6001']||{};
    DATA['6001'].greeks_daily=j.data;
    const slide=SLIDES.find(s=>s.chart_source&&s.chart_source.report==='greeks_daily');
    if(slide) renderSlide(slide);
    if(statusEl){ statusEl.textContent='✓ 已导入交易日报 '+j.date; statusEl.classList.remove('dirty'); }
  }catch(e){
    alert('导入失败：'+e.message);
    if(statusEl){ statusEl.textContent='导入失败'; statusEl.classList.remove('dirty'); }
  }finally{ input.value=''; }
}

// ---------- 导出 PDF ----------
async function exportPDF(ev){
  const btn=(ev&&ev.target)||document.querySelector('.btn.primary');
  const old=btn?btn.textContent:''; if(btn){btn.textContent='生成中…';btn.disabled=true;}
  const b64=await buildPDF();
  const blob=new Blob([Uint8Array.from(atob(b64),c=>c.charCodeAt(0))],{type:'application/pdf'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a'); a.href=url; a.download=`场外衍生品风险管理周报_${WEEK}.pdf`;
  document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
  if(btn){btn.textContent=old;btn.disabled=false;}
}

// 供自动化调用：返回 PDF 的 base64（不含前缀）
async function buildPDF(){
  const {jsPDF}=window.jspdf;
  const pdf=new jsPDF({orientation:'landscape',unit:'px',format:[1280,720],compress:true});
  const slides=document.querySelectorAll('.slide');
  document.body.classList.add('is-exporting');
  try{
    for(let i=0;i<slides.length;i++){
      const canvas=await html2canvas(slides[i],{scale:2,backgroundColor:'#ffffff',logging:false,useCORS:true});
      const img=canvas.toDataURL('image/jpeg',0.92);
      if(i>0) pdf.addPage([1280,720],'landscape');
      pdf.addImage(img,'JPEG',0,0,1280,720);
    }
  }finally{
    document.body.classList.remove('is-exporting');
  }
  return pdf.output('datauristring').split(',')[1];
}

// ---------- 渲染图表 ----------
function scopeText(s){
  const src=s.chart_source||{};
  let d=null;
  if(src.site==='6001'){
    let key=src.report;
    const map={'月度名义本金趋势':'monthly_notional','月度产品数量统计':'monthly_product_count',
      '月度保证金统计':'monthly_margin','绝对盈亏分析':'pnl_analysis','因子分解':'hedge_factor',
      '投资累计占资收益率':'daily_capital_yield','名义本金收益率分析':'yield_rate_analysis'};
    d=DATA['6001'][map[key]||key];
  } else if(src.site==='6002'){
    const name=src.report||'';
    const code=(src.param||'').match(/=(\d{6})/)?.[1]||(name.includes('300')?'000300':'000852');
    let k='basis_implied__'+code;
    if(name.includes('volatility_hv')) k='volatility_hv__'+code;
    else if(name.includes('skew')) k='volatility_skew__'+code;
    else if(name.includes('correlation')) k='basis_correlation__'+code;
    d=DATA['6002'][k];
  }
  if(!d) return '';
  let txt=d.subtitle||d.section_title||'';
  // 日期范围随本页所选区间联动：取过滤后实际数据的首末日期
  const rows=(ranged(d,rangeOf(s.page)).data)||[];
  const dk=rows.length?(rows[0].trade_date!==undefined?'trade_date':rows[0].date!==undefined?'date':rows[0].as_of!==undefined?'as_of':rows[0].year_month!==undefined?'year_month':null):null;
  if(dk && /日期范围/.test(txt)){
    const lo=rows[0][dk], hi=rows[rows.length-1][dk];
    txt=txt.replace(/(日期范围[:：])[^;；]*/, '$1'+lo+' ~ '+hi);
  }
  return txt;
}
function renderSlide(s){
  const el=document.getElementById('chart-'+s.page);
  if(!el) return;
  const scope=document.getElementById('scope-'+s.page);
  if(scope){
    const rep=s.chart_source?.report||'';
    if(rep.startsWith('monthly_notional')||rep==='greeks_daily') scope.textContent='';
    else if(s.stats) scope.textContent='分位数口径：所选区间内 20 日历史波动率序列的 5% / 50% / 95% 分位（线性插值）';
    else scope.textContent=scopeText(s);
  }
  if(charts[s.page]){ charts[s.page].dispose(); delete charts[s.page]; }
  el.innerHTML='';
  const opt=chartOptionFor(s);
  if(opt&&opt._html){ el.innerHTML=opt._html; return; }
  if(!opt){ el.innerHTML='<div style="display:flex;align-items:center;justify-content:center;height:100%;color:#6b7885;font-size:13px;letter-spacing:.5px">（该区间暂无匹配数据）</div>'; return; }
  const chart=echarts.init(el); chart.setOption(opt); charts[s.page]=chart;
}
function renderCharts(){
  SLIDES.forEach(s=>{ if(['chart+insight','chart+multiview'].includes(s.type)) renderSlide(s); });
}

// ---------- 每页区间控件 ----------
function pageBounds(s,b){
  const start=s.chart_source?.range_start;
  return start?{lo:start,hi:b.hi}:b;
}
function bindPageRange(s,b){
  const wrap=document.querySelector(`.page-range[data-page="${s.page}"]`);
  if(!wrap) return;
  const rs=wrap.querySelector('.pr-start'), re=wrap.querySelector('.pr-end');
  const bounds=pageBounds(s,b);
  const r=rangeOf(s.page);
  // 默认值：全量数据范围；view 中已保存的值由 restoreView 恢复
  if(!rs.value && bounds.lo) rs.value=bounds.lo;
  if(!re.value && bounds.hi) re.value=bounds.hi;
  if(rs.value && bounds.lo && rs.value<bounds.lo) rs.value=bounds.lo;
  if(re.value && bounds.hi && re.value>bounds.hi) re.value=bounds.hi;
  rs.min=re.min=bounds.lo||undefined; rs.max=re.max=bounds.hi||undefined;
  r.start=rs.value; r.end=re.value;
  const apply=()=>{
    r.start=rs.value||''; r.end=re.value||'';
    if(r.start && r.end && r.start>r.end){ r.end=r.start; re.value=r.end; }
    renderSlide(s);
    markDirty();
  };
  rs.addEventListener('change',apply);
  re.addEventListener('change',apply);
}

// ---------- 封面数据摘要 / 章节导览 ----------
function buildCover(){
  const ghost=document.getElementById('cover-ghost');
  if(ghost) ghost.textContent=WEEK.split('-')[1]||WEEK;
  const wrap=document.getElementById('cover-stats');
  if(!wrap) return;
  const defs=[['monthly_notional__hedge_otc','对冲端场外期权'],
    ['monthly_notional__structured_note','收益凭证'],
    ['monthly_notional__invest_otc','投资端场外期权']];
  const items=defs.map(([k,label])=>{
    const rows=(DATA['6001']&&DATA['6001'][k]&&DATA['6001'][k].data)||[];
    const last=rows[rows.length-1];
    if(!last||last.outstanding_notional==null) return null;
    return {label,ym:last.year_month||'',value:(last.outstanding_notional/1e8).toFixed(1)};
  }).filter(Boolean);
  if(!items.length){ wrap.style.display='none'; return; }
  wrap.innerHTML=items.map(i=>
    `<div class="cs-item"><div class="cs-label">${i.label}存续<span class="cs-ym">${i.ym}</span></div>`+
    `<div class="cs-value">${i.value}<span class="cs-unit">亿元</span></div></div>`).join('');
}
function buildSections(){
  const pad=n=>String(n).padStart(2,'0');
  SLIDES.filter(s=>s.type==='section').forEach((sec,idx)=>{
    const start=SLIDES.indexOf(sec);
    const items=[];
    for(let i=start+1;i<SLIDES.length;i++){
      const s=SLIDES[i];
      if(s.type==='section'||s.type==='cover') break;
      items.push(s);
    }
    const el=document.getElementById('slide-'+sec.page);
    if(!el) return;
    const no=pad(idx+1);
    const ghost=el.querySelector('.section-ghost');
    const kick=el.querySelector('.section-kicker');
    const agenda=el.querySelector('.section-agenda');
    el.dataset.part=no;
    items.forEach(s=>{ const t=document.getElementById('slide-'+s.page); if(t) t.dataset.part=no; });
    if(ghost) ghost.textContent=no;
    if(kick) kick.textContent=`PART ${no}`+(items.length?` · P${pad(items[0].page)} – P${pad(items[items.length-1].page)}`:'');
    if(agenda){
      agenda.classList.toggle('cols-2',items.length>4);
      agenda.innerHTML=items.map(s=>
        `<div class="sa-item"><span class="sa-no">${pad(s.page)}</span><span class="sa-title">${s.title}</span></div>`).join('');
    }
  });
}

// ---------- 初始化 ----------
window.addEventListener('DOMContentLoaded',()=>{
  statusEl=document.getElementById('status');
  restoreScenarioItems();
  restoreView();
  document.querySelectorAll('.insight-text').forEach(refreshInsight);
  buildCover();
  buildSections();
  const b=dataBounds();
  SLIDES.forEach(s=>{
    if(!['chart+insight','chart+multiview'].includes(s.type)) return;
    bindPageRange(s, b);
  });
  document.querySelectorAll('.scenario-item').forEach(item=>{
    bindScenarioItem(item,Number(item.closest('.scenario-panel').dataset.page));
  });
  document.querySelectorAll('.scenario-panel').forEach(panel=>{
    bindScenarioDates(panel,Number(panel.dataset.page));
  });
  document.querySelectorAll('.report-import-input').forEach(el=>{
    el.addEventListener('change',()=>importDailyReport(el));
  });
  renderCharts();
  document.querySelectorAll('[data-key]').forEach(el=>{
    if(el.tagName==='INPUT') return;
    el.addEventListener('input',()=>{ markDirty(); if(el.classList.contains('insight-text')) refreshInsight(el); });
    el.addEventListener('blur',()=>{ if(el.innerText.trim()==='') el.innerHTML=''; if(el.classList.contains('insight-text')) refreshInsight(el); });
  });
  window.addEventListener('resize',()=>Object.values(charts).forEach(c=>c.resize()));
});
