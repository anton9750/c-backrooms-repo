#include "gl_core.h"
#define GLFW_INCLUDE_NONE
#include <GLFW/glfw3.h>

#define X(ret, name, params) name##_t name##_ptr = nullptr;
GL_FUNC_LIST
#undef X

void load_gl_functions() {
#define X(ret, name, params) name##_ptr = (name##_t)glfwGetProcAddress(#name);
    GL_FUNC_LIST
#undef X
}
