import os, config

def test_resolve_path_and_guards():
    assert config.resolve_path('') == ''
    assert config.resolve_path('C:/tmp/x.json') == 'C:/tmp/x.json'
    resolved = config.resolve_path('sub/a.json')
    assert os.path.isabs(resolved) and resolved.replace('\\', '/').endswith('sub/a.json')
    assert config.system_enabled('NON_EXISTENT_SYS') is False
    assert config.db_enabled() is True
    assert config.layer_on('ut') is True
    assert config.layer_on('unknown_layer') is False
