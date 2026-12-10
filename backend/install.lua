-- Puts a downloaded version into the game folder and can undo it.
--
-- Installing moves every file from steamapps\content\app_<appid>\depot_<id> into the game
-- folder. A game file that gets replaced is moved into a backup folder first, on the same
-- drive as the game so that is instant. Restoring moves those files back and deletes the
-- files the old version added. The work runs in small steps so a big game never blocks
-- the plugin for long, and the frontend can show progress between steps.
--
-- Errors are short codes, the frontend turns them into text.

local fs         = require("fs")
local cjson      = require("json")
local utils      = require("utils")
local common     = require("common")

local M = {}

local jobs = {}
local next_id = 0

local function size_of(e)
    return e.size or fs.file_size(e.path) or 0
end

-- Moves a file. Falls back to copy and delete when the two paths are on different drives.
local function move(from, to)
    fs.create_directories(fs.parent_path(to))
    if fs.rename(from, to) then return true end
    if fs.copy(from, to) then
        fs.remove(from)
        return true
    end
    return false
end

local function decode(text)
    if not text then return nil end
    local ok, v = pcall(cjson.decode, text)
    if ok then return v end
    return nil
end

local function write_json(path, value)
    fs.create_directories(fs.parent_path(path))
    local f = io.open(path, "wb")
    if not f then return false end
    f:write(cjson.encode(value))
    f:close()
    return true
end

local function safe_name(s)
    return type(s) == "string" and s:match("^[%w%-_]+$") ~= nil
end

function M.folder_stats(path)
    local files, bytes = 0, 0
    for _, e in ipairs(fs.list_recursive(path) or {}) do
        if e.is_file then
            files = files + 1
            bytes = bytes + size_of(e)
        end
    end
    return files, bytes
end

-- Which manifest each finished download_depot folder holds. Steam doesn't write this down.
local function marks_path(content)
    return fs.join(content, "old-versions.json")
end

function M.read_marks(appid, content)
    return decode(common.read_file(marks_path(content or common.content_folder(appid)))) or {}
end

function M.write_mark(appid, depot, manifest, content)
    content = content or common.content_folder(appid)
    local marks = M.read_marks(appid, content)
    marks[tostring(depot)] = manifest and tostring(manifest) or nil
    return write_json(marks_path(content), marks)
end

local function backup_root(appid)
    local lib = common.find_app(appid)
    if not lib then return nil end
    return fs.join(lib, "steamapps", "old-versions-backup", "app_" .. appid)
end

function M.list_backups(appid, root)
    root = root or backup_root(appid)
    local list = {}
    if not root then return list end
    for _, e in ipairs(fs.list(root) or {}) do
        if e.is_directory then
            local info = decode(common.read_file(fs.join(e.path, "info.json")))
            if info then
                table.insert(list, {
                    id = e.name,
                    label = info.label,
                    created = info.created,
                    depots = info.depots,
                    replaced = #(info.replaced or {}),
                    added = #(info.added or {}),
                    finished = info.finished == true,
                })
            end
        end
    end
    table.sort(list, function(a, b) return a.id > b.id end)
    return list
end

function M.delete_backup(appid, id)
    local root = backup_root(appid)
    if not root or not safe_name(id) then return false end
    return fs.remove_all(fs.join(root, id)) ~= nil
end

local function save_info(job)
    write_json(fs.join(job.backup, "info.json"), {
        label = job.label,
        created = job.created,
        depots = job.depots,
        replaced = job.replaced,
        added = job.added,
        finished = job.done == true and not job.error,
    })
end

local function result(job)
    return cjson.encode({
        id = job.id,
        kind = job.kind,
        done = job.done == true,
        error = job.error,
        file = job.error_file,
        files_done = job.i - 1,
        files_total = #job.files,
        bytes_done = job.bytes_done,
        bytes_total = job.bytes_total,
    })
end

local function fail(code)
    return cjson.encode({ error = code, done = true })
end

-- opts: installdir, content (folder with depot_<id> folders), backup_root, depots (list), label
function M.begin_install(opts)
    if not opts.installdir or not fs.is_directory(opts.installdir) or not opts.backup_root then
        return fail("not_installed")
    end

    local created = os.time()
    local name = os.date("%Y%m%d-%H%M%S", created)
    local backup = fs.join(opts.backup_root, name)
    local n = 1
    while fs.exists(backup) do
        n = n + 1
        backup = fs.join(opts.backup_root, name .. "-" .. n)
    end

    next_id = next_id + 1
    local job = {
        id = next_id, kind = "install", installdir = opts.installdir, content = opts.content, label = opts.label,
        created = created, backup = backup, depots = {}, files = {}, i = 1, bytes_done = 0, bytes_total = 0,
        replaced = {}, added = {}, seen = {},
    }

    local marks = M.read_marks(nil, opts.content)
    for _, depot in ipairs(opts.depots) do
        local src = fs.join(opts.content, "depot_" .. depot)
        if fs.is_directory(src) then
            table.insert(job.depots, { depot = depot, manifest = marks[depot] })
            for _, e in ipairs(fs.list_recursive(src) or {}) do
                if e.is_file then
                    local size = size_of(e)
                    table.insert(job.files, { src = e.path, rel = fs.relative(e.path, src), size = size })
                    job.bytes_total = job.bytes_total + size
                end
            end
        end
    end
    if #job.files == 0 then return fail("nothing_downloaded") end

    save_info(job)
    jobs[job.id] = job
    return result(job)
end

function M.start_install(appid, depots, label)
    local _, _, installdir = common.find_app(appid)
    local list = {}
    for depot in tostring(depots):gmatch("%d+") do table.insert(list, depot) end
    return M.begin_install({
        installdir = installdir,
        content = common.content_folder(appid),
        backup_root = backup_root(appid),
        depots = list,
        label = label,
    })
end

function M.begin_restore(installdir, dir)
    local info = decode(common.read_file(fs.join(dir, "info.json")))
    if not info or not installdir then return fail("no_backup") end

    next_id = next_id + 1
    local job = { id = next_id, kind = "restore", installdir = installdir, backup = dir, files = {}, i = 1, bytes_done = 0, bytes_total = 0 }
    for _, rel in ipairs(info.added or {}) do table.insert(job.files, { rel = rel, action = "remove" }) end
    for _, rel in ipairs(info.replaced or {}) do table.insert(job.files, { rel = rel, action = "put_back" }) end
    jobs[job.id] = job
    return result(job)
end

function M.start_restore(appid, id)
    local root = backup_root(appid)
    local _, _, installdir = common.find_app(appid)
    if not root or not safe_name(id) then return fail("no_backup") end
    return M.begin_restore(installdir, fs.join(root, id))
end

local function step_install(job, f)
    local target = fs.join(job.installdir, f.rel)
    local key = f.rel:lower()
    if job.seen[key] then
        -- two depots ship the same file, the later one wins and the first backup stays
        fs.remove(target)
    elseif fs.exists(target) then
        if not move(target, fs.join(job.backup, "files", f.rel)) then return "backup_failed" end
        table.insert(job.replaced, f.rel)
    else
        table.insert(job.added, f.rel)
    end
    job.seen[key] = true
    if not move(f.src, target) then return "copy_failed" end
    job.bytes_done = job.bytes_done + f.size
end

local function step_restore(job, f)
    local target = fs.join(job.installdir, f.rel)
    if f.action == "remove" then
        fs.remove(target)
    else
        if fs.exists(target) then fs.remove(target) end
        if not move(fs.join(job.backup, "files", f.rel), target) then return "restore_failed" end
    end
end

-- Works for about a second, then returns progress. Call again until done is true.
function M.step(id)
    local job = jobs[tonumber(id) or -1]
    if not job then return fail("unknown_job") end

    local start = utils.time()
    while job.i <= #job.files and utils.time() - start < 1.0 do
        local f = job.files[job.i]
        local err
        if job.kind == "install" then err = step_install(job, f) else err = step_restore(job, f) end
        if err then
            job.error = err
            job.error_file = f.rel
            job.done = true
            break
        end
        job.i = job.i + 1
    end
    if job.i > #job.files then job.done = true end

    if job.kind == "install" then
        save_info(job)
        if job.done and not job.error then
            -- the download folders are empty now, clean them up
            for _, d in ipairs(job.depots) do
                local src = fs.join(job.content, "depot_" .. d.depot)
                if M.folder_stats(src) == 0 then fs.remove_all(src) end
                M.write_mark(nil, d.depot, nil, job.content)
            end
        end
    elseif job.done and not job.error then
        fs.remove_all(job.backup)
    end

    local out = result(job)
    if job.done then jobs[job.id] = nil end
    return out
end

return M
