-- Colin's Quest screenshot runner (Mesen2 testRunner). Env via CQ_* exported vars.
local frame = 0
local pending = {}
local outdir = os.getenv('CQ_OUT') or '/tmp'
local route = nil
local tps = {}
local dumps = {}
for pair in string.gmatch(os.getenv('CQ_SCHED') or '', '[^;]+') do
  local a,b,k = string.match(pair, '(%d+),(%d+),(%a+)')
  route = route or {}
  table.insert(route, {tonumber(a), tonumber(b), k})
end
for trip in string.gmatch(os.getenv('CQ_TP') or '', '[^;]+') do
  local f,x,y = string.match(trip, '(%d+),(%d+),(%d+)')
  table.insert(tps, {tonumber(f), tonumber(x), tonumber(y)})
end
for pair in string.gmatch(os.getenv('CQ_DUMP') or '', '[^;]+') do
  local f,lab = string.match(pair, '(%d+),(%w+)')
  table.insert(dumps, {tonumber(f), lab})
end
local stopat = tonumber(os.getenv('CQ_STOP') or '600')
local function log(s) print(s) io.stdout:flush() end
emu.addEventCallback(function() emu.setInput(pending, 0) end, emu.eventType.inputPolled)
emu.addEventCallback(function()
  frame = frame + 1
  pending = {}
  if route then
    for _, s in ipairs(route) do
      if frame >= s[1] and frame <= s[2] then pending[s[3]] = true end
    end
  end
  for _, t in ipairs(tps) do
    if frame == t[1] then
      emu.write(0x04F9, t[2] % 256, emu.memType.nesMemory)
      emu.write(0x04FA, math.floor(t[2]/256) % 256, emu.memType.nesMemory)
      emu.write(0x04FB, t[3] % 256, emu.memType.nesMemory)
      emu.write(0x04FC, math.floor(t[3]/256) % 256, emu.memType.nesMemory)
    end
  end
  for _, d in ipairs(dumps) do
    if frame == d[1] then
      local mx = emu.read(0x04F9,1) + emu.read(0x04FA,1)*256
      local my = emu.read(0x04FB,1) + emu.read(0x04FC,1)*256
      local f = io.open(outdir .. '/' .. d[2] .. '.png', 'wb')
      f:write(emu.takeScreenshot()); f:close()
      log(string.format('CQDUMP %s %d %d', d[2], mx, my))
    end
  end
  if frame >= stopat then
    log('CQDONE ' .. frame)
    emu.stop(0)
  end
end, emu.eventType.endFrame)
