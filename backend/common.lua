local millennium = require("millennium")
local fs         = require("fs")

local M = {}

-- Reads a whole text file, or nil if it can't be opened.
function M.read_file(path)
    local f = io.open(path, "rb")
    if not f then return nil end
    local data = f:read("*a")
    f:close()
    return data
end

-- All Steam library folders, read from libraryfolders.vdf. The main Steam folder is always first.
function M.library_folders()
    local steam = millennium.steam_path()
    local folders = { steam }
    local vdf = M.read_file(fs.join(steam, "steamapps", "libraryfolders.vdf"))
    if vdf then
        for path in vdf:gmatch('"path"%s*"([^"]+)"') do
            path = path:gsub("\\\\", "\\")
            local seen = false
            for _, p in ipairs(folders) do
                if p:lower() == path:lower() then seen = true end
            end
            if not seen then table.insert(folders, path) end
        end
    end
    return folders
end

-- Finds the library and appmanifest of an installed app. Returns lib, acf text, install folder.
function M.find_app(appid)
    for _, lib in ipairs(M.library_folders()) do
        local acf = M.read_file(fs.join(lib, "steamapps", "appmanifest_" .. appid .. ".acf"))
        if acf then
            local dir = acf:match('"installdir"%s*"([^"]+)"')
            return lib, acf, dir and fs.join(lib, "steamapps", "common", dir) or nil
        end
    end
    return nil
end

function M.content_folder(appid)
    return fs.join(millennium.steam_path(), "steamapps", "content", "app_" .. appid)
end

return M
