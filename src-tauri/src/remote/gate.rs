//! What a paired device may do. Every call from another Mac passes `check` before it
//! reaches the engine, and every engine event passes `event_visible` before it leaves.
//!
//! Anything not listed here is refused, so new engine methods stay on this Mac until
//! they're added on purpose. Methods that act on this Mac itself (Finder, file
//! dialogs, paths on its disk, app settings, the playit.gg account) are never listed.

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    /// Sees servers, consoles, players and graphs.
    Viewer,
    /// Also starts and stops, runs commands, manages players and makes backups.
    Moderator,
    /// Also changes settings, files, add-ons, worlds and versions, and creates servers.
    Admin,
}

impl Role {
    pub fn label(self) -> &'static str {
        match self {
            Role::Viewer => "Viewer",
            Role::Moderator => "Moderator",
            Role::Admin => "Admin",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Access {
    pub role: Role,
    /// The servers this device may see. `None`: every server, including new ones.
    #[serde(default)]
    pub servers: Option<Vec<String>>,
}

impl Access {
    pub fn sees(&self, server: &str) -> bool {
        self.servers.as_ref().is_none_or(|list| list.iter().any(|s| s == server))
    }
}

/// Server ids are 8 lowercase hex digits (src/main/server-manager.ts).
pub fn is_server_id(s: &str) -> bool {
    s.len() == 8 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Scope {
    /// Not about one server.
    Global,
    /// The first argument is a server id the device must be allowed to see.
    Server,
    /// The first argument is a transfer token this connection was given.
    Token,
}

fn rule(method: &str) -> Option<(Role, Scope)> {
    use Role::*;
    use Scope::*;
    Some(match method {
        "engine:hello" | "servers:list" | "system:info" => (Viewer, Global),
        "servers:log" | "servers:stats" | "network:get" | "tunnel:get" | "players:get" | "world:get" | "backups:list" | "addons:list" | "addons:providers"
        | "gamerules:get" => (Viewer, Server),

        "servers:start" | "servers:stop" | "servers:restart" | "servers:command" | "servers:quick" | "players:action" | "backups:create"
        | "network:check" => (Moderator, Server),

        "versions:list" | "servers:create" => (Admin, Global),
        "settings:get" | "settings:save" | "gamerules:set" | "icon:remove" | "servers:change-version" | "servers:fix" | "servers:cancel-install"
        | "network:upnp" | "tunnel:enable" | "modrinth:search" | "modrinth:install" | "addons:search" | "addons:install" | "addons:project" | "files:list" | "files:read" | "files:write" | "files:image"
        | "files:create" | "files:rename" | "files:duplicate" | "files:trash" | "files:compress" | "files:extract" | "world:reset"
        | "backups:restore" | "backups:delete" | "backups:schedule" | "addons:enable" | "addons:remove" | "transfer:upload"
        | "transfer:download" => (Admin, Server),

        // Granted along with the token, which only an Admin call hands out.
        "transfer:chunk" | "transfer:finish" | "transfer:read" | "transfer:close" => (Viewer, Token),

        _ => return None,
    })
}

pub const HOST_ONLY: &str = "That only works on the host Mac.";

/// Whether this device may make this call. `has_token` says whether a transfer token
/// was handed to this connection.
pub fn check(access: &Access, method: &str, args: &[Value], has_token: impl Fn(&str) -> bool) -> Result<(), String> {
    let arg = |i: usize| args.get(i).and_then(Value::as_str);
    let invalid = || "Invalid request.".to_string();

    // Images the server pages show: brand logos and skins are public, icons belong to a server.
    if method == "asset:get" {
        return match (arg(0), arg(1)) {
            (Some("brand" | "skin"), Some(_)) => Ok(()),
            (Some("icon"), Some(id)) if is_server_id(id) && access.sees(id) => Ok(()),
            _ => Err(invalid()),
        };
    }

    let Some((need, scope)) = rule(method) else {
        return Err(HOST_ONLY.into());
    };
    if access.role < need {
        return Err(format!("Your role on this Mac can’t do that. Ask its owner for {} access.", need.label()));
    }
    match scope {
        Scope::Global => {
            if method == "servers:create" && access.servers.is_some() {
                return Err("Only devices that can manage every server can create new ones.".into());
            }
            Ok(())
        }
        Scope::Server => {
            let id = arg(0).filter(|s| is_server_id(s)).ok_or_else(invalid)?;
            if access.sees(id) {
                Ok(())
            } else {
                Err("This device can’t manage that server.".into())
            }
        }
        Scope::Token => match arg(0) {
            Some(t) if has_token(t) => Ok(()),
            _ => Err("That transfer has ended. Try again.".into()),
        },
    }
}

/// Removes what a device mustn't see from a result.
pub fn filter_result(access: &Access, method: &str, mut result: Value) -> Value {
    match method {
        "servers:list" => {
            if let Value::Array(list) = &mut result {
                list.retain(|s| s["config"]["id"].as_str().is_some_and(|id| access.sees(id)));
            }
        }
        // The playit.gg approval page links whoever opens it first to the agent.
        "tunnel:get" => {
            if let Some(o) = result.as_object_mut() {
                if o.contains_key("linkUrl") {
                    o.insert("linkUrl".into(), Value::Null);
                }
            }
        }
        _ => {}
    }
    result
}

/// Whether an engine event goes to this device.
pub fn event_visible(access: &Access, channel: &str, args: &Value) -> bool {
    match channel {
        "servers:update" => args[0]["config"]["id"].as_str().is_some_and(|id| access.sees(id)),
        "servers:removed" | "servers:log" | "servers:data" | "servers:stats" => args[0].as_str().is_some_and(|id| access.sees(id)),
        "engine:ready" => true,
        _ => false,
    }
}

fn clip(s: &str, n: usize) -> String {
    let s = s.trim();
    if s.chars().count() <= n {
        s.to_string()
    } else {
        format!("{}…", s.chars().take(n).collect::<String>())
    }
}

/// What a device did, for the server's activity feed ("Sam’s MacBook stopped the server").
pub fn describe(method: &str, args: &[Value]) -> Option<String> {
    let s = |i: usize| args.get(i).and_then(Value::as_str).unwrap_or_default();
    let o = args.get(1).cloned().unwrap_or(Value::Null);
    let field = |k: &str| o[k].as_str().unwrap_or_default().to_string();
    Some(match method {
        "servers:start" => "started the server".into(),
        "servers:stop" => "stopped the server".into(),
        "servers:restart" => "restarted the server".into(),
        "servers:command" => format!("ran /{}", clip(s(1).trim_start_matches('/'), 80)),
        "servers:quick" => match field("type").as_str() {
            "announce" => format!("announced “{}”", clip(&field("message"), 80)),
            "save" => "saved the world".into(),
            "time" => format!("set the time to {}", field("value")),
            "weather" => format!("set the weather to {}", field("value")),
            _ => return None,
        },
        "players:action" => {
            let name = clip(&field("name"), 16);
            match field("type").as_str() {
                "allow" => format!("let {name} join"),
                "disallow" => format!("removed {name} from the allowed players"),
                "op" => format!("made {name} an operator"),
                "deop" => format!("removed {name} as an operator"),
                "ban" => format!("banned {name}"),
                "unban" => format!("unbanned {name}"),
                "kick" => format!("kicked {name}"),
                "whitelist" if o["enabled"] == Value::Bool(true) => "turned on the allowed players list".into(),
                "whitelist" => "turned off the allowed players list".into(),
                _ => return None,
            }
        }
        "backups:create" => "made a backup".into(),
        "backups:restore" => "restored a backup".into(),
        "backups:delete" => "deleted a backup".into(),
        "backups:schedule" => "changed the backup schedule".into(),
        "settings:save" => "changed the settings".into(),
        "gamerules:set" => format!("set the game rule {} to {}", clip(s(1), 60), args.get(2).map(Value::to_string).unwrap_or_default()),
        "servers:change-version" => format!("changed the version to {}", clip(s(1), 40)),
        "servers:fix" => "applied a fix".into(),
        "world:reset" => "made a new world".into(),
        "modrinth:install" => "installed an add-on from Modrinth".into(),
        "addons:enable" => format!("turned {} {}", if args.get(2) == Some(&Value::Bool(true)) { "on" } else { "off" }, clip(s(1), 60)),
        "addons:remove" => format!("removed {}", clip(s(1), 60)),
        "files:write" => format!("edited {}", clip(s(1), 80)),
        "files:rename" => format!("renamed {}", clip(s(1), 80)),
        "files:trash" => "moved files to the Trash".into(),
        "icon:remove" => "removed the server icon".into(),
        "network:upnp" | "tunnel:enable" => "changed how friends connect".into(),
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const A: &str = "ab12cd34";
    const B: &str = "ffff0000";

    fn access(role: Role, servers: Option<&[&str]>) -> Access {
        Access { role, servers: servers.map(|l| l.iter().map(|s| s.to_string()).collect()) }
    }

    fn ok(a: &Access, method: &str, args: Value) -> bool {
        check(a, method, args.as_array().unwrap(), |t| t == "tok").is_ok()
    }

    #[test]
    fn roles_build_on_each_other() {
        let viewer = access(Role::Viewer, None);
        let moderator = access(Role::Moderator, None);
        let admin = access(Role::Admin, None);
        assert!(ok(&viewer, "servers:log", json!([A])));
        assert!(!ok(&viewer, "servers:start", json!([A])));
        assert!(ok(&moderator, "servers:start", json!([A])));
        assert!(ok(&moderator, "players:action", json!([A, {"type": "kick", "name": "x"}])));
        assert!(!ok(&moderator, "settings:save", json!([A, {}])));
        assert!(!ok(&moderator, "files:read", json!([A, "server.properties"])));
        assert!(ok(&admin, "settings:save", json!([A, {}])));
        assert!(ok(&admin, "servers:create", json!([{}])));
    }

    #[test]
    fn this_macs_own_things_never_leave_it() {
        let admin = access(Role::Admin, None);
        for m in [
            "servers:delete",
            "servers:protect",
            "servers:show-folder",
            "icon:choose",
            "icon:set",
            "addons:add",
            "addons:show",
            "world:import",
            "world:export",
            "files:upload",
            "files:export",
            "files:open",
            "files:reveal",
            "files:path",
            "backups:show",
            "network:router",
            "tunnel:link",
            "tunnel:unlink",
            "app:settings",
            "app:settings:set",
            "app:open-external",
            "app:copy",
            "app:show-data",
            "downloads:source",
            "engine:shutdown",
            "servers:note",
            "something:new",
        ] {
            assert_eq!(check(&admin, m, &[json!(A)], |_| true), Err(HOST_ONLY.to_string()), "{m} must stay on the host");
        }
    }

    #[test]
    fn server_limits_apply_to_calls_and_events() {
        let limited = access(Role::Admin, Some(&[A]));
        assert!(ok(&limited, "files:read", json!([A, "x"])));
        assert!(!ok(&limited, "files:read", json!([B, "x"])));
        // Play-side game folders use other scopes, which are never server ids.
        assert!(!ok(&limited, "files:read", json!(["game:default", "x"])));
        assert!(!ok(&access(Role::Admin, None), "files:list", json!(["game:default", ""])));
        assert!(!ok(&limited, "servers:create", json!([{}])));

        assert!(event_visible(&limited, "servers:log", &json!([A, []])));
        assert!(!event_visible(&limited, "servers:log", &json!([B, []])));
        assert!(event_visible(&limited, "servers:update", &json!([{"config": {"id": A}}])));
        assert!(!event_visible(&limited, "servers:update", &json!([{"config": {"id": B}}])));
        assert!(!event_visible(&limited, "host:tray", &json!([true])));

        let list = json!([{"config": {"id": A}}, {"config": {"id": B}}]);
        assert_eq!(filter_result(&limited, "servers:list", list).as_array().unwrap().len(), 1);
    }

    #[test]
    fn transfers_need_their_token() {
        let viewer = access(Role::Viewer, None);
        assert!(ok(&viewer, "transfer:read", json!(["tok", 0, 10])));
        assert!(!ok(&viewer, "transfer:read", json!(["other", 0, 10])));
        assert!(!ok(&viewer, "transfer:download", json!([A, {"purpose": "world"}])));
    }

    #[test]
    fn icons_follow_server_limits() {
        let limited = access(Role::Viewer, Some(&[A]));
        assert!(ok(&limited, "asset:get", json!(["icon", A])));
        assert!(!ok(&limited, "asset:get", json!(["icon", B])));
        assert!(ok(&limited, "asset:get", json!(["skin", "Steve"])));
        assert!(!ok(&limited, "asset:get", json!(["file", "/etc/passwd"])));
    }

    #[test]
    fn hides_the_playit_approval_link() {
        let out = filter_result(&access(Role::Admin, None), "tunnel:get", json!({"linked": false, "linkUrl": "https://playit.gg/claim/x"}));
        assert_eq!(out["linkUrl"], Value::Null);
    }

    #[test]
    fn describes_actions_for_the_activity_feed() {
        assert_eq!(describe("servers:stop", &[json!(A)]).as_deref(), Some("stopped the server"));
        assert_eq!(describe("players:action", &[json!(A), json!({"type": "ban", "name": "Griefer"})]).as_deref(), Some("banned Griefer"));
        assert_eq!(describe("servers:command", &[json!(A), json!("/op Sam")]).as_deref(), Some("ran /op Sam"));
        assert_eq!(describe("servers:log", &[json!(A)]), None);
    }
}
