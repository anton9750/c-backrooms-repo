// gl_core.h - tiny hand-rolled OpenGL 3.3 core loader.
// Avoids needing glad/glew as an external dependency: we only load the
// handful of functions this project actually calls, via glfwGetProcAddress.
#pragma once

// On Windows, GL/gl.h depends on APIENTRY/WINGDIAPI/CALLBACK macros that
// come from windows.h. It must be included first, or gl.h's declarations
// parse incorrectly under MSVC (missing type specifier / redefinition
// errors for WINGDIAPI / APIENTRY).
#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

#include <GL/gl.h>

#ifndef GL_GLEXT_PROTOTYPES
#define GL_GLEXT_PROTOTYPES
#endif

// ---- types that core GL headers don't always provide ----
typedef char GLchar;
typedef ptrdiff_t GLsizeiptr;
typedef ptrdiff_t GLintptr;

// X-macro list: (returnType, name, paramList)
#define GL_FUNC_LIST \
    X(void,  glGenVertexArrays, (GLsizei n, GLuint* arrays)) \
    X(void,  glBindVertexArray, (GLuint array)) \
    X(void,  glDeleteVertexArrays, (GLsizei n, const GLuint* arrays)) \
    X(void,  glGenBuffers, (GLsizei n, GLuint* buffers)) \
    X(void,  glBindBuffer, (GLenum target, GLuint buffer)) \
    X(void,  glBufferData, (GLenum target, GLsizeiptr size, const void* data, GLenum usage)) \
    X(void,  glBufferSubData, (GLenum target, GLintptr offset, GLsizeiptr size, const void* data)) \
    X(void,  glDeleteBuffers, (GLsizei n, const GLuint* buffers)) \
    X(void,  glVertexAttribPointer, (GLuint index, GLint size, GLenum type, GLboolean normalized, GLsizei stride, const void* pointer)) \
    X(void,  glEnableVertexAttribArray, (GLuint index)) \
    X(void,  glDisableVertexAttribArray, (GLuint index)) \
    X(GLuint, glCreateShader, (GLenum type)) \
    X(void,  glShaderSource, (GLuint shader, GLsizei count, const GLchar* const* string, const GLint* length)) \
    X(void,  glCompileShader, (GLuint shader)) \
    X(void,  glGetShaderiv, (GLuint shader, GLenum pname, GLint* params)) \
    X(void,  glGetShaderInfoLog, (GLuint shader, GLsizei bufSize, GLsizei* length, GLchar* infoLog)) \
    X(GLuint, glCreateProgram, (void)) \
    X(void,  glAttachShader, (GLuint program, GLuint shader)) \
    X(void,  glLinkProgram, (GLuint program)) \
    X(void,  glGetProgramiv, (GLuint program, GLenum pname, GLint* params)) \
    X(void,  glGetProgramInfoLog, (GLuint program, GLsizei bufSize, GLsizei* length, GLchar* infoLog)) \
    X(void,  glUseProgram, (GLuint program)) \
    X(void,  glDeleteShader, (GLuint shader)) \
    X(void,  glDeleteProgram, (GLuint program)) \
    X(GLint, glGetUniformLocation, (GLuint program, const GLchar* name)) \
    X(void,  glUniform1f, (GLint location, GLfloat v0)) \
    X(void,  glUniform1i, (GLint location, GLint v0)) \
    X(void,  glUniform2f, (GLint location, GLfloat v0, GLfloat v1)) \
    X(void,  glUniform3f, (GLint location, GLfloat v0, GLfloat v1, GLfloat v2)) \
    X(void,  glUniform4f, (GLint location, GLfloat v0, GLfloat v1, GLfloat v2, GLfloat v3)) \
    X(void,  glUniformMatrix4fv, (GLint location, GLsizei count, GLboolean transpose, const GLfloat* value)) \
    X(void,  glGenFramebuffers, (GLsizei n, GLuint* framebuffers)) \
    X(void,  glBindFramebuffer, (GLenum target, GLuint framebuffer)) \
    X(void,  glFramebufferTexture2D, (GLenum target, GLenum attachment, GLenum textarget, GLuint texture, GLint level)) \
    X(void,  glDeleteFramebuffers, (GLsizei n, const GLuint* framebuffers)) \
    X(GLenum, glCheckFramebufferStatus, (GLenum target)) \
    X(void,  glGenRenderbuffers, (GLsizei n, GLuint* renderbuffers)) \
    X(void,  glBindRenderbuffer, (GLenum target, GLuint renderbuffer)) \
    X(void,  glRenderbufferStorage, (GLenum target, GLenum internalformat, GLsizei width, GLsizei height)) \
    X(void,  glFramebufferRenderbuffer, (GLenum target, GLenum attachment, GLenum renderbuffertarget, GLuint renderbuffer)) \
    X(void,  glDeleteRenderbuffers, (GLsizei n, const GLuint* renderbuffers)) \
    X(void,  glActiveTexture, (GLenum texture)) \
    X(void,  glGenerateMipmap, (GLenum target)) \
    X(void,  glDrawBuffers, (GLsizei n, const GLenum* bufs))

#define X(ret, name, params) typedef ret (*name##_t) params; extern name##_t name##_ptr;
GL_FUNC_LIST
#undef X

#define glGenVertexArrays glGenVertexArrays_ptr
#define glBindVertexArray glBindVertexArray_ptr
#define glDeleteVertexArrays glDeleteVertexArrays_ptr
#define glGenBuffers glGenBuffers_ptr
#define glBindBuffer glBindBuffer_ptr
#define glBufferData glBufferData_ptr
#define glBufferSubData glBufferSubData_ptr
#define glDeleteBuffers glDeleteBuffers_ptr
#define glVertexAttribPointer glVertexAttribPointer_ptr
#define glEnableVertexAttribArray glEnableVertexAttribArray_ptr
#define glDisableVertexAttribArray glDisableVertexAttribArray_ptr
#define glCreateShader glCreateShader_ptr
#define glShaderSource glShaderSource_ptr
#define glCompileShader glCompileShader_ptr
#define glGetShaderiv glGetShaderiv_ptr
#define glGetShaderInfoLog glGetShaderInfoLog_ptr
#define glCreateProgram glCreateProgram_ptr
#define glAttachShader glAttachShader_ptr
#define glLinkProgram glLinkProgram_ptr
#define glGetProgramiv glGetProgramiv_ptr
#define glGetProgramInfoLog glGetProgramInfoLog_ptr
#define glUseProgram glUseProgram_ptr
#define glDeleteShader glDeleteShader_ptr
#define glDeleteProgram glDeleteProgram_ptr
#define glGetUniformLocation glGetUniformLocation_ptr
#define glUniform1f glUniform1f_ptr
#define glUniform1i glUniform1i_ptr
#define glUniform2f glUniform2f_ptr
#define glUniform3f glUniform3f_ptr
#define glUniform4f glUniform4f_ptr
#define glUniformMatrix4fv glUniformMatrix4fv_ptr
#define glGenFramebuffers glGenFramebuffers_ptr
#define glBindFramebuffer glBindFramebuffer_ptr
#define glFramebufferTexture2D glFramebufferTexture2D_ptr
#define glDeleteFramebuffers glDeleteFramebuffers_ptr
#define glCheckFramebufferStatus glCheckFramebufferStatus_ptr
#define glGenRenderbuffers glGenRenderbuffers_ptr
#define glBindRenderbuffer glBindRenderbuffer_ptr
#define glRenderbufferStorage glRenderbufferStorage_ptr
#define glFramebufferRenderbuffer glFramebufferRenderbuffer_ptr
#define glDeleteRenderbuffers glDeleteRenderbuffers_ptr
#define glActiveTexture glActiveTexture_ptr
#define glGenerateMipmap glGenerateMipmap_ptr
#define glDrawBuffers glDrawBuffers_ptr

// GL constants that may be missing from old system GL/gl.h headers
#ifndef GL_ARRAY_BUFFER
#define GL_ARRAY_BUFFER 0x8892
#endif
#ifndef GL_ELEMENT_ARRAY_BUFFER
#define GL_ELEMENT_ARRAY_BUFFER 0x8893
#endif
#ifndef GL_STATIC_DRAW
#define GL_STATIC_DRAW 0x88E4
#endif
#ifndef GL_DYNAMIC_DRAW
#define GL_DYNAMIC_DRAW 0x88E8
#endif
#ifndef GL_FRAGMENT_SHADER
#define GL_FRAGMENT_SHADER 0x8B30
#endif
#ifndef GL_VERTEX_SHADER
#define GL_VERTEX_SHADER 0x8B31
#endif
#ifndef GL_COMPILE_STATUS
#define GL_COMPILE_STATUS 0x8B81
#endif
#ifndef GL_LINK_STATUS
#define GL_LINK_STATUS 0x8B82
#endif
#ifndef GL_FRAMEBUFFER
#define GL_FRAMEBUFFER 0x8D40
#endif
#ifndef GL_RENDERBUFFER
#define GL_RENDERBUFFER 0x8D41
#endif
#ifndef GL_COLOR_ATTACHMENT0
#define GL_COLOR_ATTACHMENT0 0x8CE0
#endif
#ifndef GL_DEPTH_ATTACHMENT
#define GL_DEPTH_ATTACHMENT 0x8D00
#endif
#ifndef GL_DEPTH_COMPONENT24
#define GL_DEPTH_COMPONENT24 0x81A6
#endif
#ifndef GL_FRAMEBUFFER_COMPLETE
#define GL_FRAMEBUFFER_COMPLETE 0x8CD5
#endif
#ifndef GL_CLAMP_TO_EDGE
#define GL_CLAMP_TO_EDGE 0x812F
#endif
#ifndef GL_TEXTURE0
#define GL_TEXTURE0 0x84C0
#endif
#ifndef GL_TEXTURE1
#define GL_TEXTURE1 0x84C1
#endif
#ifndef GL_TEXTURE2
#define GL_TEXTURE2 0x84C2
#endif
#ifndef GL_TEXTURE3
#define GL_TEXTURE3 0x84C3
#endif
#ifndef GL_MULTISAMPLE
#define GL_MULTISAMPLE 0x809D
#endif
#ifndef GL_TEXTURE_WRAP_R
#define GL_TEXTURE_WRAP_R 0x8072
#endif
#ifndef GL_FUNC_ADD
#define GL_FUNC_ADD 0x8006
#endif
#ifndef GL_CLAMP_TO_BORDER
#define GL_CLAMP_TO_BORDER 0x812D
#endif

void load_gl_functions();
