#import <AppKit/AppKit.h>
#include <node_api.h>
#include <string.h>

@interface ChatDockReloadButton : NSButton {
    napi_env _env;
    napi_ref _handler;
    napi_async_context _context;
}
- (void)bindHandler:(napi_value)handler environment:(napi_env)env;
- (void)clearHandler;
@end

static void ClearHandler(void *context) {
    [(__bridge ChatDockReloadButton *)context clearHandler];
}

@implementation ChatDockReloadButton
- (void)bindHandler:(napi_value)handler environment:(napi_env)env {
    if (napi_create_reference(env, handler, 1, &_handler) != napi_ok) return;
    _env = env;
    napi_value name;
    napi_create_string_utf8(env, "ChatDock reload button", NAPI_AUTO_LENGTH, &name);
    napi_async_init(env, NULL, name, &_context);
    napi_add_env_cleanup_hook(env, ClearHandler, (__bridge void *)self);
    self.target = self;
    self.action = @selector(reload:);
}

- (void)clearHandler {
    if (!_env) return;
    if (_context) napi_async_destroy(_env, _context);
    napi_delete_reference(_env, _handler);
    _env = NULL;
}

- (void)dealloc {
    if (_env) napi_remove_env_cleanup_hook(_env, ClearHandler, (__bridge void *)self);
    [self clearHandler];
}

- (void)reload:(id)sender {
    if (!_env) return;
    napi_handle_scope scope;
    if (napi_open_handle_scope(_env, &scope) != napi_ok) return;
    napi_value handler, receiver;
    napi_get_reference_value(_env, _handler, &handler);
    napi_get_global(_env, &receiver);
    napi_make_callback(_env, _context, receiver, handler, 0, NULL, NULL);
    napi_close_handle_scope(_env, scope);
}
@end

napi_value SetReloadButton(napi_env env, napi_callback_info info) {
    size_t count = 3;
    napi_value args[3];
    napi_get_cb_info(env, info, &count, args, NULL, NULL);
    void *handle;
    size_t size;
    char label[256];
    if (count < 2 || napi_get_buffer_info(env, args[0], &handle, &size) != napi_ok
        || size != sizeof(NSView *) || napi_get_value_string_utf8(env, args[1], label, sizeof(label), NULL) != napi_ok) {
        napi_throw_type_error(env, NULL, "Expected a native window handle and a reload label.");
        return NULL;
    }

    // Electron returns the NSView pointer stored inside a Buffer.
    void *viewPointer;
    memcpy(&viewPointer, handle, sizeof(viewPointer));
    NSWindow *window = [(__bridge NSView *)viewPointer window];
    ChatDockReloadButton *button = nil;
    for (NSTitlebarAccessoryViewController *accessory in window.titlebarAccessoryViewControllers) {
        for (NSView *view in accessory.view.subviews) {
            if ([view isKindOfClass:ChatDockReloadButton.class]) button = (ChatDockReloadButton *)view;
        }
    }

    if (!button && window && count == 3) {
        NSView *container = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, 40, 28)];
        button = [[ChatDockReloadButton alloc] initWithFrame:NSMakeRect(0, 0, 32, 28)];
        button.bezelStyle = NSBezelStyleAccessoryBarAction;
        button.imagePosition = NSImageOnly;
        [button bindHandler:args[2] environment:env];
        [container addSubview:button];
        NSTitlebarAccessoryViewController *accessory = [[NSTitlebarAccessoryViewController alloc] init];
        accessory.layoutAttribute = NSLayoutAttributeRight;
        accessory.view = container;
        [window addTitlebarAccessoryViewController:accessory];
    }
    NSString *title = [NSString stringWithUTF8String:label];
    button.image = [NSImage imageWithSystemSymbolName:@"arrow.clockwise" accessibilityDescription:title];
    button.toolTip = title;
    button.accessibilityLabel = title;
    return NULL;
}
